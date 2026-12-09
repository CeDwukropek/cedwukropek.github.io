# Bambu Lab (P1S) filament tracker.
# Listens to the printer over local MQTT. When a print ends (finished, failed or cancelled)
# it downloads the job's .3mf over FTPS, works out grams used per filament and writes
# logs + new quantities to Firebase, the same collections the web app reads.
#
# Finished print: grams from the slicer (slice_info used_g).
# Failed/cancelled: grams from the G-code, summed up to the layer the print reached
# (the P1S does not report a G-code line number, only the layer).
#
# Filament matching: a filament in the app matches when its "bambuColor" field
# (hex like F72323) equals the color of the filament in the print. If several match,
# the material tag decides; with BAMBU_LOCATION set, only filaments in that location count.
#
# Config (environment variables):
#   BAMBU_IP, BAMBU_SERIAL, BAMBU_ACCESS_CODE   printer (screen -> Settings)
#   FIREBASE_KEY       path to the Firebase service account JSON (default: key.json next to this file)
#   BAMBU_LOCATION     optional, e.g. "Kraków"
#   STATE_FILE         optional, default: tracker_state.json next to this file
#
# Usage:
#   python bambu_tracker.py                 run the tracker
#   python bambu_tracker.py --check FILE    dry run on a local .gcode.3mf: print what it would count
#   python bambu_tracker.py --selftest

import io
import json
import math
import os
import re
import sys
import tempfile
import threading
import time
import zipfile

from bambu_probe import ImplicitFTP_TLS, read_used_grams, tls_context

HERE = os.path.dirname(os.path.abspath(__file__))
ACTIVE = ("PREPARE", "RUNNING", "PAUSE")
ENDED = ("FINISH", "FAILED")
# 1.75 mm PLA, used only when the 3MF has no length for a filament
FALLBACK_G_PER_MM = math.pi * 0.875**2 * 1.24 / 1000


def log(msg):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), msg, flush=True)


# ---------- G-code ----------

E_RE = re.compile(r"\bE(-?\d*\.?\d+)")
LAYER_RE = re.compile(r"^M73\s+L(\d+)")
TOOL_RE = re.compile(r"^T(\d+)\b")


def gcode_extrusion(lines):
    """Sum extruded mm per tool. Returns (totals, snapshots) where snapshots[n] are the
    totals at the moment layer n starts (from Bambu's "M73 L<n>" markers)."""
    totals, snapshots = {}, {}
    tool, relative, last_e = None, True, 0.0
    for raw in lines:
        line = raw.split(";", 1)[0].strip()
        if not line:
            continue
        m = LAYER_RE.match(line)
        if m:
            snapshots.setdefault(int(m.group(1)), dict(totals))
            continue
        m = TOOL_RE.match(line)
        if m:
            t = int(m.group(1))
            if t < 255:  # T255 / T1000 etc. are special commands, not filaments
                tool = t
            continue
        if line.startswith("M83"):
            relative = True
        elif line.startswith("M82"):
            relative = False
        elif line.startswith("G92"):
            m = E_RE.search(line)
            if m:
                last_e = float(m.group(1))
        elif line[:3] in ("G0 ", "G1 ", "G2 ", "G3 "):
            m = E_RE.search(line)
            if m:
                e = float(m.group(1))
                delta = e if relative else e - last_e
                last_e = e if not relative else last_e
                totals[tool] = totals.get(tool, 0.0) + delta
    # Start G-code purge happens before the first T command: give it to the first filament.
    if None in totals:
        first = next((k for k in totals if k is not None), 0)
        extra = totals.pop(None)
        totals[first] = totals.get(first, 0.0) + extra
        for snap in snapshots.values():
            if None in snap:
                snap[first] = snap.get(first, 0.0) + snap.pop(None)
    return totals, snapshots


def mm_reached(totals, snapshots, layer):
    """Extruded mm per tool when the print stopped during `layer`.
    shortcut: counts half of the stopped layer; the P1S gives no finer position."""
    if layer not in snapshots:
        return None
    before = snapshots[layer]
    after = snapshots.get(layer + 1, totals)
    keys = set(before) | set(after)
    return {k: before.get(k, 0.0) + (after.get(k, 0.0) - before.get(k, 0.0)) / 2 for k in keys}


# ---------- 3MF ----------

def usage_from_3mf(fileobj, finished, layer=None, percent=None):
    """Return [{id, type, color, planned_g, used_g}] for one print job."""
    all_filaments = read_used_grams(fileobj)
    fileobj.seek(0)
    with zipfile.ZipFile(fileobj) as z:
        gcodes = sorted(n for n in z.namelist() if re.fullmatch(r"Metadata/plate_\d+\.gcode", n))
        if len(gcodes) != 1:
            # shortcut: a job file normally holds just the printed plate; handle more if it ever happens
            raise ValueError(f"expected one plate G-code in 3MF, found {gcodes}")
        plate = re.search(r"plate_(\d+)", gcodes[0]).group(1)
        filaments = [f for f in all_filaments if f["plate"] == plate]

        reached = None
        if not finished and layer:
            with z.open(gcodes[0]) as g:
                totals, snapshots = gcode_extrusion(io.TextIOWrapper(g, encoding="utf-8", errors="replace"))
            reached = mm_reached(totals, snapshots, layer)

    result = []
    for f in filaments:
        planned = f["used_g"]
        if finished:
            used = planned
        elif reached is not None:
            g_per_mm = planned / (f["used_m"] * 1000) if f["used_m"] else FALLBACK_G_PER_MM
            used = reached.get(int(f["id"]) - 1, 0.0) * g_per_mm
        elif percent is not None:
            used = planned * percent / 100  # no layer markers found: fall back to printer progress
        else:
            used = 0.0
        result.append({
            "id": f["id"],
            "type": f["type"],
            "color": (f["color"] or "").lstrip("#")[:6].upper(),
            "planned_g": round(planned, 2),
            "used_g": round(max(0.0, min(used, planned)), 2),
        })
    return result


def download_3mf(ip, code, gcode_file):
    """Download the job file from the printer into a temp file and return it (seeked to 0)."""
    name = gcode_file.split("/")[-1]
    candidates = [gcode_file] if gcode_file.startswith("/") else []
    candidates += [f"/cache/{name}", f"/{name}"]
    ftp = ImplicitFTP_TLS(context=tls_context(), timeout=30)
    ftp.connect(ip, 990)
    ftp.login("bblp", code)
    ftp.prot_p()
    try:
        for path in candidates:
            tmp = tempfile.TemporaryFile()
            try:
                ftp.retrbinary(f"RETR {path}", tmp.write)
                tmp.seek(0)
                log(f"downloaded {path}")
                return tmp
            except Exception:
                tmp.close()
        raise FileNotFoundError(f"job file not found on printer, tried {candidates}")
    finally:
        try:
            ftp.quit()
        except Exception:
            pass


# ---------- matching ----------

def match_filament(filaments, color, ftype, location=None):
    """Pick the app filament for a print color. Returns its id or None if none/ambiguous."""
    pool = [
        f for f in filaments
        if (f.get("bambuColor") or "").lstrip("#")[:6].upper() == color
        and (not location or location in (f.get("tags", {}).get("location") or []))
    ]
    if len(pool) > 1:
        pool = [f for f in pool if ftype in (f.get("tags", {}).get("material") or [])] or pool
    return pool[0]["id"] if len(pool) == 1 else None


# ---------- Firebase ----------

class Firebase:
    def __init__(self, key_path):
        import firebase_admin
        from firebase_admin import credentials, firestore

        firebase_admin.initialize_app(credentials.Certificate(key_path))
        self.fs = firestore
        self.db = firestore.client()

    def save_job(self, job_key, job_name, finished, usage, location):
        fs, db = self.fs, self.db
        filaments = [{"id": d.id, **d.to_dict()} for d in db.collection("filaments").stream()]
        entries = []
        for u in usage:
            if u["used_g"] <= 0:
                continue
            fid = match_filament(filaments, u["color"], u["type"], location)
            if not fid:
                log(f"  no filament in the app for {u['type']} #{u['color']} "
                    f"(set bambuColor={u['color']} on it); logged as unassigned")
            entries.append((fid, u))
        if not entries:
            log("  nothing extruded, nothing to save")
            return

        safe_key = re.sub(r"[^\w-]", "_", job_key)

        @fs.transactional
        def write(tx):
            log_refs = [db.collection("logs").document(f"bambu-{safe_key}-{u['id']}") for _, u in entries]
            if any(r.get(transaction=tx).exists for r in log_refs):
                return False  # already saved (e.g. tracker restarted)
            fil_refs = {fid: db.collection("filaments").document(fid) for fid, _ in entries if fid}
            quantities = {fid: (r.get(transaction=tx).to_dict() or {}).get("quantity", 0) for fid, r in fil_refs.items()}
            for ref, (fid, u) in zip(log_refs, entries):
                tx.set(ref, {
                    "filamentID": fid or "",
                    # The app shows a failed log as planned grams crossed out, then planned * progress%.
                    "quantity": -(u["used_g"] if finished else u["planned_g"]),
                    "progress": 100 if finished else round(u["used_g"] / u["planned_g"] * 100, 2) if u["planned_g"] else 0,
                    "status": "finished" if finished else "failed",
                    "time": fs.SERVER_TIMESTAMP,
                    "source": "bambu",
                    "job": job_name,
                    "color": u["color"],
                    "type": u["type"],
                })
                if fid:
                    quantities[fid] = round(quantities[fid] - u["used_g"], 2)
            for fid, ref in fil_refs.items():
                tx.update(ref, {"quantity": quantities[fid]})
            return True

        if write(db.transaction()):
            for fid, u in entries:
                log(f"  saved {u['used_g']} g of {u['type']} #{u['color']} -> {fid or 'unassigned'}")
        else:
            log("  job was already saved, skipping")


# ---------- printer state ----------

class Tracker:
    def __init__(self, ip, serial, code, firebase, location, state_file):
        self.ip, self.serial, self.code = ip, serial, code
        self.firebase, self.location, self.state_file = firebase, location, state_file
        self.status = {}
        self.job = self._load()
        self.last_save = 0.0

    def _load(self):
        try:
            with open(self.state_file, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def _save(self, force=False):
        # Throttled: the printer sends ~1 message/s; no need to write the disk that often.
        if force or time.time() - self.last_save > 30:
            tmp = self.state_file + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.job, f)
            os.replace(tmp, self.state_file)
            self.last_save = time.time()

    def on_status(self, update):
        self.status.update(update)  # P1S sends partial updates; merge them
        s = self.status
        state, gfile = s.get("gcode_state"), s.get("gcode_file") or ""
        task_id = str(s.get("task_id") or "0")

        if state in ACTIVE and gfile:
            j = self.job
            if not j or j.get("done") or j.get("gcode_file") != gfile or (task_id != "0" and j.get("task_id") != task_id):
                key = task_id if task_id != "0" else f"{gfile}@{int(time.time())}"
                self.job = {"key": key, "task_id": task_id, "gcode_file": gfile,
                            "name": s.get("subtask_name") or gfile, "layer": 0, "percent": 0, "done": False}
                log(f"print started: {self.job['name']}")
                self._save(force=True)
            layer, percent = int(s.get("layer_num") or 0), int(s.get("mc_percent") or 0)
            if layer != self.job["layer"] or percent != self.job["percent"]:
                self.job["layer"], self.job["percent"] = layer, percent
                self._save()

        elif state in ENDED and self.job and not self.job.get("done") and self.job.get("gcode_file") == gfile:
            # Only jobs we saw running: an old FINISH state at startup is ignored.
            self.job["done"] = True
            self._save(force=True)
            job, finished = dict(self.job), state == "FINISH"
            threading.Thread(target=self._process, args=(job, finished), daemon=True).start()

    def _process(self, job, finished):
        log(f"print {'finished' if finished else 'failed/cancelled'}: {job['name']} "
            f"(layer {job['layer']}, {job['percent']}%)")
        try:
            with download_3mf(self.ip, self.code, job["gcode_file"]) as f:
                usage = usage_from_3mf(f, finished, job["layer"], job["percent"])
            self.firebase.save_job(job["key"], job["name"], finished, usage, self.location)
        except Exception as e:
            # shortcut: no retry; the job is lost for automatic counting and has to be logged by hand
            log(f"  ERROR, job not saved: {type(e).__name__}: {e}")

    def run(self):
        import paho.mqtt.client as mqtt

        def on_connect(client, userdata, flags, reason_code, properties):
            if reason_code.is_failure:
                log(f"MQTT connect failed: {reason_code}")
                return
            log("MQTT connected")
            client.subscribe(f"device/{self.serial}/report")
            client.publish(f"device/{self.serial}/request",
                           json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}))

        def on_disconnect(client, userdata, flags, reason_code, properties):
            log(f"MQTT disconnected: {reason_code} (reconnecting)")

        def on_message(client, userdata, msg):
            try:
                data = json.loads(msg.payload)
            except ValueError:
                return
            if "print" in data:
                try:
                    self.on_status(data["print"])
                except Exception as e:
                    log(f"error handling status: {type(e).__name__}: {e}")

        client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        client.username_pw_set("bblp", self.code)
        client.tls_set_context(tls_context())
        client.reconnect_delay_set(min_delay=5, max_delay=120)
        client.on_connect, client.on_disconnect, client.on_message = on_connect, on_disconnect, on_message
        while True:
            try:
                client.connect(self.ip, 8883, keepalive=60)
                break
            except OSError as e:
                log(f"printer unreachable ({e}), retrying in 30 s")
                time.sleep(30)
        client.loop_forever(retry_first_connection=True)


# ---------- self-test ----------

def _fake_3mf(gcode):
    info = ('<config><plate><metadata key="index" value="1"/>'
            '<filament id="1" type="PLA" color="#F72323" used_m="1" used_g="3"/>'
            '<filament id="2" type="PLA" color="#FFFFFF" used_m="1" used_g="3"/>'
            "</plate></config>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Metadata/slice_info.config", info)
        z.writestr("Metadata/plate_1.gcode", gcode)
    buf.seek(0)
    return buf


def selftest():
    gcode = "\n".join([
        "M83", "G1 E10 ; start purge, before any T",
        "T0", "M73 L1", "G1 X1 E100", "G1 E-1", "G1 E1",
        "M73 L2", "G1 X2 E200 ; comment E999",
        "T1", "G1 E300", "T255", "G1 E50",
        "M73 L3", "G1 E400",
    ])
    totals, snaps = gcode_extrusion(gcode.splitlines())
    assert totals == {0: 310.0, 1: 750.0}, totals
    assert snaps[1] == {0: 10.0} and snaps[2] == {0: 110.0}, snaps
    # stopped during layer 2: layer 1 + half of layer 2
    assert mm_reached(totals, snaps, 2) == {0: 210.0, 1: 175.0}, mm_reached(totals, snaps, 2)
    # absolute E with reset
    t, _ = gcode_extrusion(["M82", "T0", "G92 E0", "G1 E5", "G1 E8", "G92 E0", "G1 E2"])
    assert t == {0: 10.0}, t

    done = usage_from_3mf(_fake_3mf(gcode), finished=True)
    assert [u["used_g"] for u in done] == [3, 3] and done[0]["color"] == "F72323", done
    # 3 g per 1000 mm -> 210 mm = 0.63 g, 175 mm = 0.525 g
    part = usage_from_3mf(_fake_3mf(gcode), finished=False, layer=2, percent=50)
    assert [u["used_g"] for u in part] == [0.63, 0.53], part
    nolayers = usage_from_3mf(_fake_3mf("T0\nG1 E10"), finished=False, layer=5, percent=50)
    assert [u["used_g"] for u in nolayers] == [1.5, 1.5], nolayers

    fl = [
        {"id": "a", "bambuColor": "f72323", "tags": {"material": ["PLA"], "location": ["Kraków"]}},
        {"id": "b", "bambuColor": "#F72323", "tags": {"material": ["PETG"], "location": ["Dom rodzinny"]}},
        {"id": "c", "bambuColor": "FFFFFF", "tags": {"material": ["PLA"]}},
    ]
    assert match_filament(fl, "F72323", "PLA") == "a"
    assert match_filament(fl, "F72323", "ASA") is None  # ambiguous
    assert match_filament(fl, "F72323", "ASA", "Dom rodzinny") == "b"
    assert match_filament(fl, "000000", "PLA") is None

    # state machine: old FINISH at startup ignored, new job tracked, end processed once
    state_file = os.path.join(tempfile.mkdtemp(), "state.json")
    tr = Tracker("ip", "SN", "code", None, None, state_file)
    seen = []
    tr._process = lambda job, finished: seen.append((job["name"], job["layer"], finished))
    threading_thread = threading.Thread
    threading.Thread = lambda target, args, daemon: type("T", (), {"start": lambda self: target(*args)})()
    try:
        tr.on_status({"gcode_state": "FINISH", "gcode_file": "old.3mf", "task_id": "1"})
        tr.on_status({"gcode_state": "RUNNING", "gcode_file": "a.3mf", "task_id": "2", "subtask_name": "a", "layer_num": 1})
        tr.on_status({"layer_num": 7, "mc_percent": 40})
        tr.on_status({"gcode_state": "FAILED"})
        tr.on_status({"gcode_state": "FAILED"})
        assert seen == [("a", 7, False)], seen
        # restart: state is reloaded, the already-processed job is not counted again
        tr2 = Tracker("ip", "SN", "code", None, None, state_file)
        tr2._process = tr._process
        tr2.on_status({"gcode_state": "FAILED", "gcode_file": "a.3mf", "task_id": "2"})
        # reprint of the same file over LAN (task_id 0) is a new job
        tr2.on_status({"gcode_state": "RUNNING", "gcode_file": "a.3mf", "task_id": "0", "subtask_name": "a2", "layer_num": 3})
        tr2.on_status({"gcode_state": "FINISH"})
        assert seen == [("a", 7, False), ("a2", 3, True)], seen
    finally:
        threading.Thread = threading_thread
    print("selftest OK")


def check(path):
    with open(path, "rb") as f:
        data = f.read()
    for u in usage_from_3mf(io.BytesIO(data), finished=True):
        print(f"finished:  {u['type']} #{u['color']}: {u['used_g']} g")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        name = next(n for n in z.namelist() if re.fullmatch(r"Metadata/plate_\d+\.gcode", n))
        with z.open(name) as g:
            totals, snaps = gcode_extrusion(io.TextIOWrapper(g, encoding="utf-8", errors="replace"))
    print(f"G-code: {len(snaps)} layers found, extruded mm per tool: "
          f"{ {k: round(v, 1) for k, v in totals.items()} }")
    if snaps:
        mid = max(snaps) // 2 or 1
        for u in usage_from_3mf(io.BytesIO(data), finished=False, layer=mid):
            print(f"if failed at layer {mid}: {u['type']} #{u['color']}: {u['used_g']} of {u['planned_g']} g")


if __name__ == "__main__":
    if sys.argv[1:] == ["--selftest"]:
        selftest()
    elif len(sys.argv) == 3 and sys.argv[1] == "--check":
        check(sys.argv[2])
    elif len(sys.argv) == 1:
        env = os.environ
        missing = [k for k in ("BAMBU_IP", "BAMBU_SERIAL", "BAMBU_ACCESS_CODE") if not env.get(k)]
        if missing:
            sys.exit(f"missing environment variables: {', '.join(missing)}")
        Tracker(
            env["BAMBU_IP"], env["BAMBU_SERIAL"].strip().upper(), env["BAMBU_ACCESS_CODE"],
            Firebase(env.get("FIREBASE_KEY", os.path.join(HERE, "key.json"))),
            env.get("BAMBU_LOCATION") or None,
            env.get("STATE_FILE", os.path.join(HERE, "tracker_state.json")),
        ).run()
    else:
        sys.exit("usage: bambu_tracker.py [--selftest | --check FILE.3mf]")
