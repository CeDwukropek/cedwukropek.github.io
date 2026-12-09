# Read-only probe for a Bambu Lab printer (P1S) in normal cloud mode.
# Checks two things without changing anything on the printer:
#   1. Local MQTT: does the printer send status (state, %, layer, AMS)?
#   2. FTPS: can we list files and read filament grams (used_g) from a .3mf?
#
# Usage:
#   pip install "paho-mqtt>=2"
#   python bambu_probe.py <printer_ip> <serial> <lan_access_code> [seconds] [--no-pushall]
#   python bambu_probe.py --selftest
#
# IP, serial and LAN access code: printer screen -> Settings -> WLAN / Device.
# Raw MQTT data is saved to bambu_probe_dump.json next to this script (gitignored).

import ftplib
import io
import json
import os
import ssl
import sys
import time
import xml.etree.ElementTree as ET
import zipfile

DUMP_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bambu_probe_dump.json")


def tls_context():
    # Printer uses a self-signed certificate.
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


# ---------- 3MF parsing ----------

def read_used_grams(threemf_bytes):
    """Return a list of {plate, id, type, color, used_m, used_g} from Metadata/slice_info.config."""
    src = io.BytesIO(threemf_bytes) if isinstance(threemf_bytes, bytes) else threemf_bytes
    with zipfile.ZipFile(src) as z:
        root = ET.fromstring(z.read("Metadata/slice_info.config"))
    result = []
    for plate in root.iter("plate"):
        index = next(
            (m.get("value") for m in plate.iter("metadata") if m.get("key") == "index"),
            "?",
        )
        for f in plate.iter("filament"):
            result.append({
                "plate": index,
                "id": f.get("id"),
                "type": f.get("type"),
                "color": f.get("color"),
                "used_m": float(f.get("used_m", 0)),
                "used_g": float(f.get("used_g", 0)),
            })
    return result


def selftest():
    xml = (
        '<config><plate><metadata key="index" value="1"/>'
        '<filament id="1" type="PLA" color="#FFFFFF" used_m="3.2" used_g="9.67"/>'
        '<filament id="2" type="PETG" color="#000000" used_m="1.0" used_g="3.1"/>'
        "</plate></config>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Metadata/slice_info.config", xml)
    got = read_used_grams(buf.getvalue())
    assert got == [
        {"plate": "1", "id": "1", "type": "PLA", "color": "#FFFFFF", "used_m": 3.2, "used_g": 9.67},
        {"plate": "1", "id": "2", "type": "PETG", "color": "#000000", "used_m": 1.0, "used_g": 3.1},
    ], got
    print("selftest OK")


# ---------- FTPS (implicit TLS, port 990) ----------

class ImplicitFTP_TLS(ftplib.FTP_TLS):
    """ftplib only does explicit TLS; Bambu uses implicit TLS and needs TLS session reuse."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._sock = None

    @property
    def sock(self):
        return self._sock

    @sock.setter
    def sock(self, value):
        if value is not None and not isinstance(value, ssl.SSLSocket):
            value = self.context.wrap_socket(value, server_hostname=self.host)
        self._sock = value

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)
        if self._prot_p:
            conn = self.context.wrap_socket(
                conn, server_hostname=self.host, session=self.sock.session
            )
        return conn, size


def probe_ftps(ip, code):
    print("\n=== FTPS ===")
    try:
        ftp = ImplicitFTP_TLS(context=tls_context(), timeout=15)
        ftp.connect(ip, 990)
        ftp.login("bblp", code)
        ftp.prot_p()
    except Exception as e:
        print(f"FTPS: connection/login FAILED -> {type(e).__name__}: {e}")
        print("      (probably needs LAN Only + Developer Mode on this firmware)")
        return

    print("FTPS: login OK")
    found = []
    for folder in ("/", "/cache"):
        try:
            names = ftp.nlst(folder)
        except Exception as e:
            print(f"  {folder}: cannot list ({e})")
            continue
        print(f"  {folder}: {len(names)} entries")
        for n in names[:20]:
            print(f"    {n}")
        path = lambda n: n if n.startswith("/") else f"{folder.rstrip('/')}/{n}"
        found += [path(n) for n in names if n.lower().endswith(".3mf")]

    if not found:
        print("  no .3mf files found (send a print from Bambu Studio and run again)")
    else:
        target = found[-1]
        print(f"  reading {target} ...")
        try:
            buf = io.BytesIO()
            ftp.retrbinary(f"RETR {target}", buf.write)
            for f in read_used_grams(buf.getvalue()):
                print(f"    plate {f['plate']}: {f['type']} {f['color']} -> {f['used_g']} g")
        except Exception as e:
            print(f"  reading 3MF FAILED -> {type(e).__name__}: {e}")
    try:
        ftp.quit()
    except Exception:
        pass


# ---------- MQTT ----------

def probe_mqtt(ip, serial, code, seconds, pushall=True):
    import paho.mqtt.client as mqtt

    print(f"=== MQTT (listening {seconds}s) ===")
    state = {}
    last_line = [None]
    messages = []

    def on_connect(client, userdata, flags, reason_code, properties):
        if reason_code.is_failure:
            print(f"MQTT: connect FAILED -> {reason_code}")
            return
        print("MQTT: connected")
        client.subscribe(f"device/{serial}/report")
        if pushall:
            # Status request only (no control); the P1S sends partial updates otherwise.
            client.publish(
                f"device/{serial}/request",
                json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
            )

    def on_subscribe(client, userdata, mid, reason_codes, properties):
        print(f"MQTT: subscribe result -> {[str(r) for r in reason_codes]}")

    def on_disconnect(client, userdata, flags, reason_code, properties):
        print(f"MQTT: disconnected -> {reason_code}")

    def on_message(client, userdata, msg):
        try:
            data = json.loads(msg.payload)
        except ValueError:
            return
        messages.append(data)
        p = data.get("print", {})
        state.update(p)  # P1S sends deltas; merge them
        line = (
            f"state={state.get('gcode_state')} "
            f"progress={state.get('mc_percent')}% "
            f"layer={state.get('layer_num')}/{state.get('total_layer_num')} "
            f"job={state.get('subtask_name')!r}"
        )
        if line != last_line[0]:
            print("  " + line)
            last_line[0] = line
        if "ams" in p:
            for unit in p["ams"].get("ams", []):
                for t in unit.get("tray", []):
                    if t.get("tray_type"):
                        print(
                            f"    AMS {unit.get('id')}/{t.get('id')}: {t.get('tray_type')} "
                            f"#{t.get('tray_color')} remain={t.get('remain')}%"
                        )
        if "s_obj" in p:
            print(f"    skipped objects: {p['s_obj']}")

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.username_pw_set("bblp", code)
    client.tls_set_context(tls_context())
    client.on_connect = on_connect
    client.on_message = on_message
    client.on_subscribe = on_subscribe
    client.on_disconnect = on_disconnect
    try:
        client.connect(ip, 8883, keepalive=30)
    except Exception as e:
        print(f"MQTT: cannot reach printer -> {type(e).__name__}: {e}")
        return
    client.loop_start()
    time.sleep(seconds)
    client.loop_stop()
    client.disconnect()

    print(f"MQTT: {len(messages)} messages received")
    with open(DUMP_PATH, "w", encoding="utf-8") as f:
        json.dump(messages, f, indent=2, ensure_ascii=False)
    print(f"MQTT: raw data saved to {DUMP_PATH}")


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if a != "--no-pushall"]
    if args == ["--selftest"]:
        selftest()
    elif len(args) in (3, 4):
        ip, serial, code = args[:3]
        seconds = int(args[3]) if len(args) == 4 else 30
        probe_mqtt(ip, serial.strip().upper(), code, seconds, "--no-pushall" not in sys.argv)
        probe_ftps(ip, code)
    else:
        print(__doc__ or "Usage: python bambu_probe.py <ip> <serial> <access_code> [seconds]")
        print("       python bambu_probe.py --selftest")
        sys.exit(1)
