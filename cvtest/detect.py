import os
os.environ["YOLO_OFFLINE"] = "True"

import threading
import urllib.request
import numpy as np
import cv2
from ultralytics import YOLO

STREAM_URL = "http://192.168.4.50:81/stream"

latest_frame = None
running = True
lock = threading.Lock()

def grab_frames():
    global latest_frame, running
    bytes_buf = b""
    try:
        stream = urllib.request.urlopen(STREAM_URL, timeout=5)
        print("Stream connected!", flush=True)
    except Exception as e:
        print(f"ERROR connecting to camera: {e}", flush=True)
        running = False
        return

    while running:
        try:
            bytes_buf += stream.read(4096)
        except Exception as e:
            print(f"Stream read error: {e}", flush=True)
            running = False
            break

        # Always jump to the LAST complete JPEG in the buffer to drop stale frames
        b = bytes_buf.rfind(b"\xff\xd9")
        if b != -1:
            a = bytes_buf.rfind(b"\xff\xd8", 0, b)
            if a != -1:
                jpg = bytes_buf[a:b + 2]
                bytes_buf = bytes_buf[b + 2:]
                frame = cv2.imdecode(np.frombuffer(jpg, dtype=np.uint8), cv2.IMREAD_COLOR)
                if frame is not None:
                    with lock:
                        latest_frame = frame

print("Loading yolov8n.pt...", flush=True)
model = YOLO("yolov8n.pt")

# Start background frame-grabbing thread
t = threading.Thread(target=grab_frames, daemon=True)
t.start()

print("Running detection... (Press 'q' to quit)", flush=True)

while running:
    with lock:
        frame = None if latest_frame is None else latest_frame.copy()

    if frame is None:
        continue

    # imgsz=320 runs ~3x faster on CPU than the default 640
    results = model(frame, imgsz=320, conf=0.5, verbose=False)
    annotated_frame = results[0].plot()

    cv2.imshow("Legion OV3660 - Low Latency", annotated_frame)
    if cv2.waitKey(1) & 0xFF == ord('q'):
        running = False
        break

cv2.destroyAllWindows()