import os
import signal
import threading
import time
import cv2
import numpy as np
import requests
from flask import Flask, Response, jsonify, request, send_from_directory
from vision.detector import AraneaDetector

# Exit cleanly on Ctrl+C on Windows
signal.signal(signal.SIGINT, lambda *_: os._exit(0))

app = Flask(__name__, static_folder=".", static_url_path="")

CONFIG = {
    "mock_webcam": True,
    "mcu_live": True,
    "cam_ip": "192.168.50.1",
    "mcu_ip": "192.168.4.1",
    "cam_online": False,
    "mcu_online": False,
    "cam_url": "",
    "cam_error": "",
    "fps": 0,
    "last_detections": [],
    "logs": ["[SYS] Aranea Hub started (NodeMCU 192.168.4.1 | CAM 192.168.4.50)"],
}

SNAPS_DIR = os.path.abspath("snaps")
detector = AraneaDetector(weights_path="vision/yolo26n.pt", snaps_dir=SNAPS_DIR)
snap_trigger = threading.Event()

# Disable env proxy lookup so local 192.168.x.x devices are never routed through a proxy
mcu_session = requests.Session()
mcu_session.trust_env = False
cam_session = requests.Session()
cam_session.trust_env = False


def add_log(msg: str):
    ts = time.strftime("%H:%M:%S")
    CONFIG["logs"].append(f"[{ts}] {msg}")
    CONFIG["logs"] = CONFIG["logs"][-50:]


def build_cam_candidates(raw_ip: str):
    raw = raw_ip.strip()
    if not raw:
        return []
    if raw.startswith("http://") or raw.startswith("https://"):
        return [raw]
    if "/" in raw or ":" in raw:
        return [f"http://{raw}"]
    candidates = [
        f"http://{raw}:81/stream",
        f"http://{raw}/stream",
        f"http://{raw}:80/stream",
        f"http://{raw}:81/",
        f"http://{raw}/mjpeg/1",
        f"http://{raw}/video",
        f"http://{raw}/capture",
    ]
    known = CONFIG.get("cam_url", "")
    if known and raw in known and known in candidates:
        candidates.remove(known)
        candidates.insert(0, known)
    return candidates


class Camera:
    """Reads frames from local webcam or ESP32-CAM HTTP MJPEG stream."""

    def __init__(self, source):
        self.source = source
        self.frame = None
        self.frame_id = 0
        self.lock = threading.Lock()
        self.running = True
        target = self._mjpeg_reader if isinstance(source, str) else self._webcam_reader
        self.thread = threading.Thread(target=target, daemon=True)
        self.thread.start()

    def _webcam_reader(self):
        cap = cv2.VideoCapture(self.source)
        while self.running:
            ok, frame = cap.read()
            if not ok:
                cap.release()
                time.sleep(0.8)
                cap = cv2.VideoCapture(self.source)
                continue
            CONFIG["cam_online"] = True
            CONFIG["cam_error"] = ""
            with self.lock:
                self.frame = frame
                self.frame_id += 1
        cap.release()

    def _push_jpeg(self, jpg_bytes: bytes) -> bool:
        arr = np.frombuffer(jpg_bytes, dtype=np.uint8)
        frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if frame is None:
            return False
        CONFIG["cam_online"] = True
        CONFIG["cam_error"] = ""
        with self.lock:
            self.frame = frame
            self.frame_id += 1
        return True

    def _mjpeg_reader(self):
        candidates = build_cam_candidates(self.source)
        idx = 0
        last_log_t = 0.0
        headers = {"Accept-Encoding": "identity", "Connection": "close"}

        while self.running:
            if not candidates:
                CONFIG["cam_online"] = False
                CONFIG["cam_error"] = "No CAM IP configured"
                time.sleep(1.0)
                continue

            url = candidates[idx % len(candidates)]
            idx += 1
            try:
                with cam_session.get(url, stream=True, headers=headers, timeout=(2.5, 5.0)) as resp:
                    ctype = (resp.headers.get("Content-Type") or "").lower()
                    if resp.status_code != 200 or "text/html" in ctype:
                        CONFIG["cam_online"] = False
                        CONFIG["cam_error"] = f"{url} -> HTTP {resp.status_code} ({ctype or 'no-type'})"
                        time.sleep(0.35)
                        continue

                    # Single JPEG snapshot endpoint (e.g. /capture)
                    if "image/jpeg" in ctype and "multipart" not in ctype:
                        CONFIG["cam_url"] = url
                        while self.running:
                            if self._push_jpeg(resp.content):
                                time.sleep(0.08)
                            else:
                                break
                            with cam_session.get(url, headers=headers, timeout=(2.0, 3.0)) as r2:
                                if r2.status_code != 200:
                                    break
                                resp = r2
                        continue

                    CONFIG["cam_url"] = url
                    buf = bytearray()
                    for chunk in resp.iter_content(chunk_size=1024):
                        if not self.running:
                            break
                        if not chunk:
                            continue
                        buf.extend(chunk)
                        if len(buf) > 1_500_000:
                            buf = buf[-200_000:]
                        while True:
                            start = buf.find(b"\xff\xd8")
                            if start == -1:
                                break
                            end = buf.find(b"\xff\xd9", start + 2)
                            if end == -1:
                                break
                            jpg = bytes(buf[start : end + 2])
                            del buf[: end + 2]
                            self._push_jpeg(jpg)
            except Exception as e:
                CONFIG["cam_online"] = False
                err_short = type(e).__name__
                CONFIG["cam_error"] = f"{url} -> {err_short}"
                now = time.time()
                if now - last_log_t > 5.0:
                    last_log_t = now
                    add_log(f"[CAM] {url} failed ({err_short})")
                time.sleep(0.45)

    def read(self):
        with self.lock:
            return self.frame_id, self.frame

    def stop(self):
        self.running = False
        self.thread.join(timeout=2)


cam_lock = threading.Lock()
camera = Camera(0)


def make_standby_frame(label: str, detail: str = ""):
    img = np.zeros((480, 640, 3), dtype=np.uint8)
    img[:] = (16, 10, 6)
    cv2.putText(img, "ARANEA // VISION LINK", (36, 175), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (238, 211, 34), 2)
    cv2.putText(img, label, (36, 220), cv2.FONT_HERSHEY_SIMPLEX, 0.58, (226, 232, 240), 1)
    if detail:
        cv2.putText(img, detail[:62], (36, 258), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (113, 113, 248), 1)
    cv2.putText(img, time.strftime("%H:%M:%S"), (36, 300), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (153, 211, 52), 1)
    return img


def switch_camera():
    global camera
    with cam_lock:
        if camera is not None:
            camera.stop()
        CONFIG["cam_online"] = False
        CONFIG["cam_error"] = ""
        source = 0 if CONFIG["mock_webcam"] else CONFIG["cam_ip"]
        camera = Camera(source)


def probe_devices():
    """Check NodeMCU and ESP32-CAM reachability without blocking."""
    mcu_ok = False
    try:
        r = mcu_session.get(f"http://{CONFIG['mcu_ip']}/", timeout=1.5)
        mcu_ok = r.status_code < 500
    except Exception:
        mcu_ok = False
    CONFIG["mcu_online"] = mcu_ok

    cam_ok = False
    cam_url = ""
    headers = {"Accept-Encoding": "identity", "Connection": "close"}
    for url in build_cam_candidates(CONFIG["cam_ip"]):
        try:
            with cam_session.get(url, stream=True, headers=headers, timeout=(2.0, 2.5)) as r:
                ctype = (r.headers.get("Content-Type") or "").lower()
                if r.status_code == 200 and "text/html" not in ctype:
                    cam_ok = True
                    cam_url = url
                    break
        except Exception:
            continue
    if cam_url:
        CONFIG["cam_url"] = cam_url
    if not CONFIG["mock_webcam"]:
        CONFIG["cam_online"] = cam_ok
    return mcu_ok, cam_ok, cam_url


def generate_frames():
    last_id = -1
    prev_t = time.time()
    last_standby = 0.0

    while True:
        with cam_lock:
            cam = camera
        if cam is None:
            frame_id, frame = -1, None
        else:
            frame_id, frame = cam.read()

        if frame is None or frame_id == last_id:
            now = time.time()
            if frame is None and (now - last_standby) >= 0.6:
                last_standby = now
                label = (
                    "Waiting for local Webcam (0)..."
                    if CONFIG["mock_webcam"]
                    else f"Connecting to ESP32-CAM ({CONFIG['cam_ip']})..."
                )
                detail = "" if CONFIG["mock_webcam"] else CONFIG.get("cam_error", "")
                ret, buffer = cv2.imencode(".jpg", make_standby_frame(label, detail))
                if ret:
                    yield (
                        b"--frame\r\n"
                        b"Content-Type: image/jpeg\r\n\r\n" + buffer.tobytes() + b"\r\n"
                    )
            time.sleep(0.02)
            continue
        last_id = frame_id

        force_snap = snap_trigger.is_set()
        if force_snap:
            snap_trigger.clear()

        annotated, detections, saved = detector.process_frame(frame, force_snap=force_snap)
        CONFIG["last_detections"] = detections
        if saved:
            add_log(f"[YOLO] Human alert! Saved {saved}")

        now = time.time()
        dt = max(0.001, now - prev_t)
        prev_t = now
        CONFIG["fps"] = int(round(1.0 / dt))

        ret, buffer = cv2.imencode(".jpg", annotated, [cv2.IMWRITE_JPEG_QUALITY, 80])
        if not ret:
            continue
        yield (
            b"--frame\r\n"
            b"Content-Type: image/jpeg\r\n\r\n" + buffer.tobytes() + b"\r\n"
        )


@app.route("/")
def index():
    return send_from_directory(".", "index.html")


@app.route("/video_feed")
def video_feed():
    return Response(generate_frames(), mimetype="multipart/x-mixed-replace; boundary=frame")


@app.route("/api/connect", methods=["POST"])
def api_connect():
    global camera
    data = request.get_json(silent=True) or {}
    cam_changed = False
    if "cam_ip" in data:
        new_cam = str(data["cam_ip"]).strip()
        if new_cam and new_cam != CONFIG["cam_ip"]:
            CONFIG["cam_ip"] = new_cam
            CONFIG["cam_url"] = ""
            cam_changed = True
    if "mcu_ip" in data:
        new_mcu = str(data["mcu_ip"]).strip()
        if new_mcu:
            CONFIG["mcu_ip"] = new_mcu
    if "mock_webcam" in data:
        new_mock = bool(data["mock_webcam"])
        if new_mock != CONFIG["mock_webcam"]:
            CONFIG["mock_webcam"] = new_mock
            cam_changed = True
    if "mcu_live" in data:
        CONFIG["mcu_live"] = bool(data["mcu_live"])

    if cam_changed or data.get("probe"):
        # Stop active HTTP camera stream before probing so ESP32-CAM (:81/stream) has a free slot
        if not CONFIG["mock_webcam"]:
            with cam_lock:
                if camera is not None:
                    camera.stop()
                    camera = None

    if data.get("probe"):
        mcu_ok, cam_ok, cam_url = probe_devices()
        if cam_ok and CONFIG["mock_webcam"] and "mock_webcam" in data:
            CONFIG["mock_webcam"] = False
            cam_changed = True
    else:
        mcu_ok, cam_ok, cam_url = CONFIG["mcu_online"], CONFIG["cam_online"], CONFIG["cam_url"]

    if cam_changed or data.get("probe") or camera is None:
        switch_camera()

    cam_mode = "Webcam" if CONFIG["mock_webcam"] else f"ESP32-CAM ({CONFIG['cam_ip']})"
    mcu_mode = f"NodeMCU ({CONFIG['mcu_ip']})" if CONFIG["mcu_live"] else "Mock"
    add_log(f"[NET] Cam: {cam_mode} ({'OK' if cam_ok else 'WAIT'}) | MCU: {mcu_mode} ({'OK' if mcu_ok else 'OFFLINE'})")
    return jsonify({
        "status": "ok",
        "cam": cam_mode,
        "mcu": mcu_mode,
        "cam_online": cam_ok,
        "mcu_online": mcu_ok,
        "cam_url": cam_url,
        "mock_webcam": CONFIG["mock_webcam"],
    })


@app.route("/cmd", methods=["POST"])
def api_cmd():
    data = request.get_json(silent=True) or {}
    kind = data.get("type")
    if kind == "snap":
        snap_trigger.set()
        return jsonify({"status": "snap_queued"})

    if not CONFIG["mcu_live"]:
        add_log(f"[MOCK MCU] {data}")
        return jsonify({"status": "mock_ok", "data": data})

    base = f"http://{CONFIG['mcu_ip']}"
    try:
        if kind == "servo":
            joint = str(data.get("j", "c")).lower()
            if joint not in ("c", "f", "t"):
                return jsonify({"status": "error", "detail": "invalid joint"}), 400
            angle = max(0, min(180, int(data.get("a", 90))))
            r = mcu_session.get(f"{base}/servo", params={"j": joint, "a": angle}, timeout=0.8)
            CONFIG["mcu_online"] = True
            jname = {"c": "Coxa", "f": "Femur", "t": "Tibia"}[joint]
            add_log(f"[MCU] {jname} -> {angle}° ({r.text.strip()})")
            return jsonify({"status": "sent", "reply": r.text})

        if kind == "center":
            r = mcu_session.get(f"{base}/center", timeout=0.8)
            CONFIG["mcu_online"] = True
            add_log(f"[MCU] Center All 90° ({r.text.strip()})")
            return jsonify({"status": "sent", "reply": r.text})

        if kind == "motor":
            direction = str(data.get("dir", "stop")).lower()
            if direction not in ("fwd", "rev", "stop"):
                direction = "stop"
            r = mcu_session.get(f"{base}/motor", params={"dir": direction}, timeout=0.8)
            CONFIG["mcu_online"] = True
            add_log(f"[MCU] N20 Motor -> {direction.upper()} ({r.text.strip()})")
            return jsonify({"status": "sent", "reply": r.text})

        if kind == "speed":
            val = max(0, min(255, int(data.get("val", 200))))
            r = mcu_session.get(f"{base}/speed", params={"val": val}, timeout=0.8)
            CONFIG["mcu_online"] = True
            add_log(f"[MCU] PWM Speed -> {val} ({r.text.strip()})")
            return jsonify({"status": "sent", "reply": r.text})

        return jsonify({"status": "error", "detail": f"unknown cmd: {kind}"}), 400
    except Exception as e:
        CONFIG["mcu_online"] = False
        add_log(f"[ERR] NodeMCU ({CONFIG['mcu_ip']}) unreachable: {e}")
        return jsonify({"status": "error", "detail": str(e)}), 502


@app.route("/api/status")
def api_status():
    return jsonify({
        "fps": CONFIG["fps"],
        "detections": CONFIG["last_detections"],
        "logs": CONFIG["logs"][-25:],
        "cam_ip": CONFIG["cam_ip"],
        "mcu_ip": CONFIG["mcu_ip"],
        "mock_webcam": CONFIG["mock_webcam"],
        "mcu_live": CONFIG["mcu_live"],
        "cam_online": CONFIG["cam_online"],
        "mcu_online": CONFIG["mcu_online"],
        "cam_url": CONFIG["cam_url"],
        "cam_error": CONFIG["cam_error"],
    })


@app.route("/api/snaps")
def api_snaps():
    files = sorted(
        [f for f in os.listdir(SNAPS_DIR) if f.lower().endswith((".jpg", ".jpeg", ".png"))],
        key=lambda x: os.path.getmtime(os.path.join(SNAPS_DIR, x)),
        reverse=True,
    )
    return jsonify({"snaps": files[:24]})


@app.route("/snaps/<path:filename>")
def serve_snap(filename):
    return send_from_directory(SNAPS_DIR, filename)


if __name__ == "__main__":
    print("ARANEA Hub running at http://localhost:5000")
    app.run(host="0.0.0.0", port=5000, threaded=True)
