#ifndef WEBPAGE_H
#define WEBPAGE_H

#include <Arduino.h>

static const char PROGMEM INDEX_HTML[] = R"rawliteral(
<!DOCTYPE html>
<html>
<head>
  <title>Legion Single-Leg Test</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: Arial, sans-serif; background: #121212; color: #f0f0f0; text-align: center; margin: 0; padding: 15px; }
    .container { max-width: 500px; margin: auto; display: flex; flex-direction: column; gap: 15px; }
    .card { background: #1e1e1e; padding: 15px; border-radius: 10px; border: 1px solid #333; }
    img { width: 100%; min-height: 220px; background: #000; border: 2px solid #007bff; border-radius: 8px; }
    .slider-row { display: flex; justify-content: space-between; align-items: center; margin: 10px 0; }
    input[type=range] { width: 65%; }
    .btn {
      background: #007bff; color: white; border: none; padding: 12px 18px;
      border-radius: 6px; font-size: 15px; font-weight: bold; margin: 4px;
      cursor: pointer; touch-action: none;
      user-select: none; -webkit-user-select: none;
    }
    .btn:active { background: #0056b3; }
    .btn-stop { background: #dc3545; }
    .btn-center { background: #28a745; width: 100%; margin-top: 10px; }
  </style>
</head>
<body>
  <div class="container">
    <h2>LEGION: Single-Leg &amp; Cam Test</h2>
    <div id="status" style="color:#00ff88; font-weight:bold;">JS Status: Ready</div>

    <div class="card">
      <img src="http://192.168.4.50:81/stream" id="stream" alt="Waiting for ESP32-CAM...">
    </div>

    <div class="card">
      <h3>3-DOF Leg Servos</h3>
      <div class="slider-row">
        <label>Coxa: <strong id="cVal">90</strong>&deg;</label>
        <input type="range" id="coxa" min="0" max="180" value="90"
               oninput="slideServo('c', this.value, 'cVal')"
               onchange="moveServo('c', this.value)">
      </div>
      <div class="slider-row">
        <label>Femur: <strong id="fVal">90</strong>&deg;</label>
        <input type="range" id="femur" min="0" max="180" value="90"
               oninput="slideServo('f', this.value, 'fVal')"
               onchange="moveServo('f', this.value)">
      </div>
      <div class="slider-row">
        <label>Tibia: <strong id="tVal">90</strong>&deg;</label>
        <input type="range" id="tibia" min="0" max="180" value="90"
               oninput="slideServo('t', this.value, 'tVal')"
               onchange="moveServo('t', this.value)">
      </div>
      <button class="btn btn-center" onclick="centerAll()">Center All to 90&deg;</button>
    </div>

    <div class="card">
      <h3>N20 Wheel Motor</h3>
      <div class="slider-row">
        <label>PWM Speed: <strong id="sVal">200</strong></label>
        <input type="range" min="80" max="255" value="200"
               oninput="document.getElementById('sVal').textContent=this.value"
               onchange="setSpeed(this.value)">
      </div>
      <div>
        <button class="btn"
                oncontextmenu="return false;"
                onpointerdown="motorStart(event, 'fwd')"
                onpointerup="motorStop(event)"
                onpointerleave="motorStop(event)"
                onpointercancel="motorStop(event)">Forward</button>
        <button class="btn btn-stop" onclick="motorStop(event)">STOP</button>
        <button class="btn"
                oncontextmenu="return false;"
                onpointerdown="motorStart(event, 'rev')"
                onpointerup="motorStop(event)"
                onpointerleave="motorStop(event)"
                onpointercancel="motorStop(event)">Reverse</button>
      </div>
    </div>
  </div>

  <script>
    var lastSent = { c: 0, f: 0, t: 0 };
    var motorActive = false;

    function setStatus(msg) {
      document.getElementById('status').textContent = 'JS Status: ' + msg;
    }

    function sendReq(url) {
      setStatus('Sending ' + url);
      var xhr = new XMLHttpRequest();
      xhr.onreadystatechange = function() {
        if (xhr.readyState === 4) {
          setStatus('Reply (' + xhr.status + '): ' + xhr.responseText);
        }
      };
      xhr.open('GET', url, true);
      xhr.send();
    }

    // Live throttled servo updates (max 20 updates/sec per joint)
    function slideServo(joint, angle, labelId) {
      document.getElementById(labelId).textContent = angle;
      var now = Date.now();
      if (now - lastSent[joint] >= 50) {
        lastSent[joint] = now;
        sendReq('/servo?j=' + joint + '&a=' + angle);
      }
    }

    // Final exact angle when slider is released
    function moveServo(joint, angle) {
      lastSent[joint] = Date.now();
      sendReq('/servo?j=' + joint + '&a=' + angle);
    }

    function centerAll() {
      document.getElementById('coxa').value = 90;
      document.getElementById('femur').value = 90;
      document.getElementById('tibia').value = 90;
      document.getElementById('cVal').textContent = 90;
      document.getElementById('fVal').textContent = 90;
      document.getElementById('tVal').textContent = 90;
      sendReq('/center');
    }

    function motorStart(e, dir) {
      if (e) e.preventDefault();
      motorActive = true;
      sendReq('/motor?dir=' + dir);
    }

    function motorStop(e) {
      if (e) e.preventDefault();
      if (!motorActive && e && e.type === 'pointerleave') return;
      motorActive = false;
      sendReq('/motor?dir=stop');
    }

    function setSpeed(val) {
      sendReq('/speed?val=' + val);
    }
  </script>
</body>
</html>
)rawliteral";

#endif