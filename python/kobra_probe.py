# Read-only probe for an Anycubic Kobra X in LAN mode.
# Checks whether the printer reports print state, progress, layers and filament used
# (supplies_usage, mm) over its local MQTT. It only sends status queries, no commands.
#
# Protocol as implemented by the MIT-licensed Home Assistant integrations
# grunna/ha-anycubic-kobra-x-lan and stribor/anycubic_kobrax:
#   GET  http://<ip>:18910/info          -> token, ctrlInfoUrl
#   POST <ctrlInfoUrl>?ts&nonce&sign&did -> AES-CBC encrypted MQTT credentials
#   MQTT over TLS on <ip>:9883, topics under anycubic/anycubicCloud/v1
#
# Usage (printer: Settings -> LAN mode on):
#   pip install "paho-mqtt>=2" cryptography
#   python kobra_probe.py <printer_ip> [seconds]
#   python kobra_probe.py --selftest
# Raw messages are saved to kobra_probe_dump.json next to this script (gitignored).

import base64
import hashlib
import json
import os
import random
import ssl
import string
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import uuid

HERE = os.path.dirname(os.path.abspath(__file__))
DUMP_PATH = os.path.join(HERE, "kobra_probe_dump.json")
TOPIC_BASE = "anycubic/anycubicCloud/v1"
QUERIES = ("status", "info")  # read-only queries


def md5_hex(text):
    return hashlib.md5(text.encode()).hexdigest()


def sign(token, ts, nonce):
    return md5_hex(md5_hex(token[:16]) + ts + nonce)


def decrypt_credentials(token, info_b64, iv):
    """AES-128-CBC, key = token[16:32], IV from the /ctrl response, PKCS7 padding."""
    from cryptography.hazmat.primitives import padding
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

    decryptor = Cipher(algorithms.AES(token[16:32].encode()), modes.CBC(iv.encode())).decryptor()
    padded = decryptor.update(base64.b64decode(info_b64)) + decryptor.finalize()
    unpadder = padding.PKCS7(128).unpadder()
    return json.loads(unpadder.update(padded) + unpadder.finalize())


def http_json(url, method="GET"):
    req = urllib.request.Request(url, method=method)
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read())


def get_credentials(ip):
    info = http_json(f"http://{ip}:18910/info")
    token = info.get("token") or ""
    if len(token) < 32 or not info.get("ctrlInfoUrl"):
        raise RuntimeError(f"unexpected /info answer (is LAN mode on?): keys={sorted(info)}")
    print(f"printer: {info.get('deviceName')} / {info.get('modelName')}")

    ts = str(int(time.time() * 1000))
    nonce = "".join(random.choices(string.ascii_letters + string.digits, k=6))
    query = urllib.parse.urlencode(
        {"ts": ts, "nonce": nonce, "sign": sign(token, ts, nonce), "did": uuid.uuid4().hex.upper()}
    )
    sep = "&" if "?" in info["ctrlInfoUrl"] else "?"
    ctrl = http_json(f"{info['ctrlInfoUrl']}{sep}{query}", method="POST")
    if ctrl.get("code") != 200:
        raise RuntimeError(f"/ctrl refused: code={ctrl.get('code')} msg={ctrl.get('msg')}")
    return decrypt_credentials(token, ctrl["data"]["info"], ctrl["data"]["token"])


def tls_context(creds):
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE  # printer uses a self-signed certificate
    if creds.get("devicecrt") and creds.get("devicepk"):
        # load_cert_chain only reads files
        d = tempfile.mkdtemp()
        crt, key = os.path.join(d, "c.pem"), os.path.join(d, "k.pem")
        with open(crt, "w") as f:
            f.write(creds["devicecrt"])
        with open(key, "w") as f:
            f.write(creds["devicepk"])
        ctx.load_cert_chain(crt, key)
    return ctx


def summary(payload):
    """The fields we care about, from wherever they sit in a report."""
    data = payload.get("data") if isinstance(payload.get("data"), dict) else {}
    project = data.get("project") if isinstance(data.get("project"), dict) else {}
    out = {}
    for src in (payload, data, project):
        for k in ("state", "print_status", "progress", "curr_layer", "total_layers",
                  "filename", "task_name", "taskid", "task_id", "supplies_usage",
                  "estimate_supplies_usage_g", "remain_time", "print_time", "code"):
            if k in src and k not in out:
                out[k] = src[k]
    return out


def probe(ip, seconds):
    print("=== HTTP handshake ===")
    try:
        creds = get_credentials(ip)
    except Exception as e:
        print(f"handshake FAILED -> {type(e).__name__}: {e}")
        return
    device_id = creds.get("deviceId")
    mode_id = creds.get("modelId") or creds.get("modeId") or "+"
    print(f"handshake OK: deviceId=…{str(device_id)[-6:]} modeId={mode_id} "
          f"client cert={'yes' if creds.get('devicecrt') else 'no'}")

    import paho.mqtt.client as mqtt

    print(f"\n=== MQTT (listening {seconds}s) ===")
    messages = []

    def on_connect(client, userdata, flags, reason_code, properties):
        if reason_code.is_failure:
            print(f"MQTT connect FAILED -> {reason_code}")
            return
        print("MQTT connected")
        client.subscribe(f"{TOPIC_BASE}/printer/+/{mode_id}/{device_id}/#")
        client.subscribe(f"{TOPIC_BASE}/printer/+/+/{device_id}/#")
        for q in QUERIES:
            client.publish(
                f"{TOPIC_BASE}/web/printer/{mode_id}/{device_id}/{q}",
                json.dumps({"type": q, "action": "query", "timestamp": int(time.time() * 1000),
                            "msgid": str(uuid.uuid4()), "data": None}),
            )

    def on_disconnect(client, userdata, flags, reason_code, properties):
        print(f"MQTT disconnected -> {reason_code}")

    def on_message(client, userdata, msg):
        try:
            payload = json.loads(msg.payload)
        except ValueError:
            return
        messages.append({"topic": msg.topic, "payload": payload})
        s = summary(payload) if isinstance(payload, dict) else {}
        kind = payload.get("type") if isinstance(payload, dict) else "?"
        print(f"  [{msg.topic.rsplit('/', 1)[-1]}] type={kind} {s if s else ''}")

    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,
                         client_id=f"filament-probe-{uuid.uuid4().hex[:8]}",
                         protocol=mqtt.MQTTv311)
    client.username_pw_set(creds.get("username"), creds.get("password"))
    client.tls_set_context(tls_context(creds))
    client.on_connect, client.on_disconnect, client.on_message = on_connect, on_disconnect, on_message
    try:
        client.connect(ip, 9883, keepalive=60)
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
    print(f"raw data saved to {DUMP_PATH}")


def selftest():
    from cryptography.hazmat.primitives import padding
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

    token, iv = "0123456789abcdefFEDCBA9876543210", "ivivivivivivivi1"
    plain = json.dumps({"deviceId": "D1", "username": "u", "password": "p"}).encode()
    padder = padding.PKCS7(128).padder()
    padded = padder.update(plain) + padder.finalize()
    enc = Cipher(algorithms.AES(token[16:32].encode()), modes.CBC(iv.encode())).encryptor()
    info = base64.b64encode(enc.update(padded) + enc.finalize()).decode()
    assert decrypt_credentials(token, info, iv) == {"deviceId": "D1", "username": "u", "password": "p"}

    assert sign("A" * 32, "1", "n") == md5_hex(md5_hex("A" * 16) + "1n")
    assert summary({"type": "status", "data": {"state": "printing", "progress": 40,
                                               "project": {"curr_layer": 3, "supplies_usage": 812.5}}}) == {
        "state": "printing", "progress": 40, "curr_layer": 3, "supplies_usage": 812.5}
    print("selftest OK")


if __name__ == "__main__":
    if sys.argv[1:] == ["--selftest"]:
        selftest()
    elif len(sys.argv) in (2, 3):
        probe(sys.argv[1], int(sys.argv[2]) if len(sys.argv) == 3 else 30)
    else:
        sys.exit("usage: kobra_probe.py <printer_ip> [seconds] | --selftest")
