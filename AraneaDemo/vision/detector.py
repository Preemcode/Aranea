import os
import time
from datetime import datetime
import cv2
from ultralytics import YOLO


class AraneaDetector:
    """Integrates human_detector.py logic with yolo26n.pt for the Aranea HUD."""

    def __init__(self, weights_path="vision/yolo26n.pt", snaps_dir="snaps",
                 conf=0.4, confirm_frames=5, cooldown=5.0):
        self.snaps_dir = snaps_dir
        os.makedirs(self.snaps_dir, exist_ok=True)
        self.model = YOLO(weights_path)
        self.conf = conf
        self.confirm_frames = confirm_frames
        self.cooldown = cooldown
        self.streak = 0
        self.last_saved = 0.0

    def save_snap(self, frame, prefix="human"):
        filename = f"{prefix}_{datetime.now():%Y%m%d_%H%M%S}.jpg"
        path = os.path.join(self.snaps_dir, filename)
        cv2.imwrite(path, frame)
        return filename

    def process_frame(self, frame, force_snap=False):
        # class 0 in COCO is "person"
        result = self.model.predict(
            frame, classes=[0], conf=self.conf, imgsz=480, verbose=False
        )[0]
        view = result.plot()
        count = len(result.boxes)
        self.streak = self.streak + 1 if count else 0
        confirmed = self.streak >= self.confirm_frames

        detections = []
        for box, conf in zip(result.boxes.xyxy.tolist(), result.boxes.conf.tolist()):
            x1, y1, x2, y2 = box
            centre = (x1 + x2) / 2 / max(1, frame.shape[1])
            side = "LEFT" if centre < 0.33 else "RIGHT" if centre > 0.66 else "CENTRE"
            cv2.putText(
                view, side, (int(x1), max(20, int(y2) - 8)),
                cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2
            )
            detections.append({"label": "HUMAN", "side": side, "conf": round(float(conf), 2)})

        status = f"HUMAN DETECTED: {count}" if confirmed else "Searching..."
        colour = (0, 0, 255) if confirmed else (0, 255, 0)
        cv2.putText(view, status, (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8, colour, 2)

        saved_file = None
        now = time.time()
        if force_snap:
            saved_file = self.save_snap(view, prefix="manual")
        elif confirmed and (now - self.last_saved) >= self.cooldown:
            saved_file = self.save_snap(view, prefix="human")
            self.last_saved = now

        return view, detections, saved_file
