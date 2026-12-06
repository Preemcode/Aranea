# ARANEA Prototype 1 — Local Demo Setup

## 1. Install Python Dependencies
```bash
pip install -r requirements.txt
```

## 2. Run Locally
```bash
python app.py
```
Open `http://localhost:5000` in Chrome or Edge.
- `yolo26n.pt` detects **humans (`person`)** and saves snapshots automatically to `snaps/` (or press `Q` / click **Q SNAP**).

## 3. Connect ESP32 Hardware
1. Flash `firmware/esp32_nodeMCU_code/esp32_nodeMCU_code.ino` (with `webpage.h` in the same folder) to the **ESP32 NodeMCU** (`ESP32Servo` library required).
   - Pins: Coxa=`13`, Femur=`14`, Tibia=`27`, DRV8833 N20 IN1=`25`, IN2=`26`.
   - SoftAP SSID: `LegionTest`, Password: `123456789`, NodeMCU IP: `192.168.4.1`.
   - Endpoints: `/servo?j=c|f|t&a=0..180`, `/center`, `/motor?dir=fwd|rev|stop`, `/speed?val=0..255`.
2. Ensure your **ESP32-CAM** is reachable at `192.168.50.1` (`:81/stream` or `/stream`).
3. Click **Cam: Webcam** to toggle to **Cam: ESP32** and click **Connect** in the top-left bar.
