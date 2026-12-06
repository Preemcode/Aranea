const state = {
  servos: { c: 90, f: 90, t: 90 },
  motorDir: "stop",
  motorSpeed: 200,
  motorActive: false,
  lastSent: { c: 0, f: 0, t: 0, speed: 0 },
  cleanScreen: false,
  mockWebcam: true,
  mcuLive: true,
  lastSnapsKey: "",
};

// Rigged 3D CAD hierarchy (only Leg 1 articulates; chassis stays stationary)
const cadRig = {
  ready: false,
  root: null,
  coxaPivot: null,
  femurPivot: null,
  tibiaPivot: null,
  wheelPivot: null,
  femurAxis: null,
  tibiaAxis: null,
  wheelAxis: null,
};

async function loadParts() {
  const [cockpitHtml, docsHtml] = await Promise.all([
    fetch("parts/cockpit-hud.html").then((r) => r.text()),
    fetch("parts/project-docs.html").then((r) => r.text()),
  ]);
  document.getElementById("cockpit-slot").innerHTML = cockpitHtml;
  document.getElementById("docs-slot").innerHTML = docsHtml;
}

function setCmdStatus(msg, ok = true) {
  const el = document.getElementById("cmdStatus");
  const tag = document.getElementById("jsStatusTag");
  if (el) el.textContent = msg;
  if (tag) {
    tag.textContent = ok ? "LINK OK" : "ERR";
    tag.style.color = ok ? "#34d399" : "#f87171";
  }
}

async function sendCmd(payload) {
  try {
    const res = await fetch("/cmd", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setCmdStatus(body.detail || `HTTP ${res.status}`, false);
    } else {
      setCmdStatus(body.reply ? `Reply: ${body.reply}` : `Sent: ${payload.type}`, true);
    }
    return body;
  } catch {
    setCmdStatus("Hub unreachable", false);
    return null;
  }
}

function triggerRipple(el) {
  if (!el) return;
  el.classList.add("active-key");
  const ripple = document.createElement("span");
  ripple.className = "key-ripple";
  el.appendChild(ripple);
  setTimeout(() => {
    el.classList.remove("active-key");
    ripple.remove();
  }, 420);
}

function updateCadAngles() {
  const { c, f, t } = state.servos;
  const lbl = document.getElementById("cadAngleLabel");
  if (lbl) lbl.textContent = `C:${c}° F:${f}° T:${t}°`;

  if (!cadRig.ready) return;
  const deg2rad = Math.PI / 180;
  // Only Leg 1 joints rotate; chassis remains rock-steady
  cadRig.coxaPivot.rotation.y = (c - 90) * deg2rad;
  cadRig.femurPivot.quaternion.setFromAxisAngle(cadRig.femurAxis, (90 - f) * deg2rad);
  cadRig.tibiaPivot.quaternion.setFromAxisAngle(cadRig.tibiaAxis, (t - 90) * deg2rad);
}

function slideServo(joint, rawVal) {
  const angle = Math.max(0, Math.min(180, Number(rawVal)));
  state.servos[joint] = angle;
  const valEl = document.getElementById(`${joint}Val`);
  if (valEl) valEl.textContent = `${angle}°`;
  updateCadAngles();

  const now = Date.now();
  if (now - state.lastSent[joint] >= 50) {
    state.lastSent[joint] = now;
    sendCmd({ type: "servo", j: joint, a: angle });
  }
}

function commitServo(joint, rawVal) {
  const angle = Math.max(0, Math.min(180, Number(rawVal)));
  state.servos[joint] = angle;
  state.lastSent[joint] = Date.now();
  const valEl = document.getElementById(`${joint}Val`);
  if (valEl) valEl.textContent = `${angle}°`;
  updateCadAngles();
  sendCmd({ type: "servo", j: joint, a: angle });
}

function centerAll() {
  state.servos = { c: 90, f: 90, t: 90 };
  const map = { coxaSlider: "cVal", femurSlider: "fVal", tibiaSlider: "tVal" };
  Object.entries(map).forEach(([sliderId, labelId]) => {
    const sl = document.getElementById(sliderId);
    const lb = document.getElementById(labelId);
    if (sl) sl.value = 90;
    if (lb) lb.textContent = "90°";
  });
  updateCadAngles();
  sendCmd({ type: "center" });
}

function setMotorBadge(dir) {
  const badge = document.getElementById("motorBadge");
  if (!badge) return;
  if (dir === "fwd" || dir === "rev") {
    badge.textContent = `${dir.toUpperCase()} · ${state.motorSpeed}`;
    badge.classList.add("active");
  } else {
    badge.textContent = "IDLE";
    badge.classList.remove("active");
  }
}

function motorStart(e, dir, btnEl) {
  if (e) e.preventDefault();
  triggerRipple(btnEl);
  state.motorActive = true;
  state.motorDir = dir;
  setMotorBadge(dir);
  sendCmd({ type: "motor", dir });
}

function motorStop(e, btnEl) {
  if (e) e.preventDefault();
  if (!state.motorActive && e && e.type === "pointerleave") return;
  if (btnEl) triggerRipple(btnEl);
  state.motorActive = false;
  state.motorDir = "stop";
  setMotorBadge("stop");
  sendCmd({ type: "motor", dir: "stop" });
}

function updateSpeed(val, sendNow = false) {
  state.motorSpeed = Math.max(80, Math.min(255, Number(val)));
  const sVal = document.getElementById("sVal");
  if (sVal) sVal.textContent = String(state.motorSpeed);
  if (state.motorDir !== "stop") setMotorBadge(state.motorDir);

  const now = Date.now();
  if (sendNow || now - state.lastSent.speed >= 80) {
    state.lastSent.speed = now;
    sendCmd({ type: "speed", val: state.motorSpeed });
  }
}

async function initThreeCad() {
  const container = document.getElementById("cadContainer");
  if (!window.THREE || !container || !THREE.STLLoader) return;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, container.clientWidth / container.clientHeight, 0.1, 100);

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setClearColor(0x000000, 0);
  container.appendChild(renderer.domElement);

  // Subtle ground reference grid
  const grid = new THREE.GridHelper(3.4, 12, 0x164e63, 0x0f172a);
  grid.position.y = -0.35;
  scene.add(grid);

  // Simple spherical orbit camera state
  const orbit = { theta: 0.72, phi: 1.02, radius: 3.45, dragging: false, px: 0, py: 0 };
  const target = new THREE.Vector3(0.28, 0.05, 0.22);

  function applyOrbit() {
    camera.position.set(
      target.x + orbit.radius * Math.sin(orbit.phi) * Math.cos(orbit.theta),
      target.y + orbit.radius * Math.cos(orbit.phi),
      target.z + orbit.radius * Math.sin(orbit.phi) * Math.sin(orbit.theta)
    );
    camera.lookAt(target);
  }
  applyOrbit();

  container.addEventListener("pointerdown", (e) => {
    orbit.dragging = true;
    orbit.px = e.clientX;
    orbit.py = e.clientY;
  });
  window.addEventListener("pointermove", (e) => {
    if (!orbit.dragging) return;
    const dx = e.clientX - orbit.px;
    const dy = e.clientY - orbit.py;
    orbit.px = e.clientX;
    orbit.py = e.clientY;
    orbit.theta -= dx * 0.01;
    orbit.phi = Math.max(0.22, Math.min(1.52, orbit.phi - dy * 0.01));
    applyOrbit();
  });
  window.addEventListener("pointerup", () => { orbit.dragging = false; });
  container.addEventListener("wheel", (e) => {
    e.preventDefault();
    orbit.radius = Math.max(1.8, Math.min(5.5, orbit.radius + e.deltaY * 0.002));
    applyOrbit();
  }, { passive: false });

  const resetBtn = document.getElementById("cadResetBtn");
  if (resetBtn) {
    resetBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      orbit.theta = 0.72;
      orbit.phi = 1.02;
      orbit.radius = 3.45;
      applyOrbit();
    });
  }

  const rig = await fetch("assets/cad/rig.json").then((r) => r.json()).catch(() => null);
  if (!rig) return;

  const loader = new THREE.STLLoader();
  const loadGeo = (url) =>
    new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));

  try {
    const [chassisGeo, coxaGeo, femurGeo, tibiaGeo, wheelGeo] = await Promise.all([
      loadGeo("assets/cad/chassis.stl"),
      loadGeo("assets/cad/coxa.stl"),
      loadGeo("assets/cad/femur.stl"),
      loadGeo("assets/cad/tibia.stl"),
      loadGeo("assets/cad/wheel.stl"),
    ]);

    const scale = 2.4 / 376.6;
    const [cx, cy, cz] = rig.modelCenter;

    const root = new THREE.Group();
    root.scale.set(scale, scale, scale);
    root.position.set(-cx * scale, -cy * scale, -cz * scale);
    scene.add(root);

    const chassisMat = new THREE.MeshBasicMaterial({ color: 0x0ea5e9, wireframe: true, transparent: true, opacity: 0.24 });
    const legMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee, wireframe: true, transparent: true, opacity: 0.86 });
    const tibiaMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9, wireframe: true, transparent: true, opacity: 0.92 });
    const wheelMat = new THREE.MeshBasicMaterial({ color: 0xfbbf24, wireframe: true, transparent: true, opacity: 0.95 });

    // Stationary chassis + other 3 legs
    root.add(new THREE.Mesh(chassisGeo, chassisMat));

    // Coxa pivot
    const cp = rig.coxa.pivot;
    const coxaPivot = new THREE.Group();
    coxaPivot.position.set(cp[0], cp[1], cp[2]);
    root.add(coxaPivot);
    const coxaMesh = new THREE.Mesh(coxaGeo, legMat);
    coxaMesh.position.set(-cp[0], -cp[1], -cp[2]);
    coxaPivot.add(coxaMesh);

    // Femur pivot (child of Coxa)
    const fp = rig.femur.pivot;
    const femurPivot = new THREE.Group();
    femurPivot.position.set(fp[0] - cp[0], fp[1] - cp[1], fp[2] - cp[2]);
    coxaPivot.add(femurPivot);
    const femurMesh = new THREE.Mesh(femurGeo, legMat);
    femurMesh.position.set(-fp[0], -fp[1], -fp[2]);
    femurPivot.add(femurMesh);

    // Tibia pivot (child of Femur)
    const tp = rig.tibia.pivot;
    const tibiaPivot = new THREE.Group();
    tibiaPivot.position.set(tp[0] - fp[0], tp[1] - fp[1], tp[2] - fp[2]);
    femurPivot.add(tibiaPivot);
    const tibiaMesh = new THREE.Mesh(tibiaGeo, tibiaMat);
    tibiaMesh.position.set(-tp[0], -tp[1], -tp[2]);
    tibiaPivot.add(tibiaMesh);

    // N20 Wheel pivot (child of Tibia)
    const wp = rig.wheel.pivot;
    const wheelPivot = new THREE.Group();
    wheelPivot.position.set(wp[0] - tp[0], wp[1] - tp[1], wp[2] - tp[2]);
    tibiaPivot.add(wheelPivot);
    const wheelMesh = new THREE.Mesh(wheelGeo, wheelMat);
    wheelMesh.position.set(-wp[0], -wp[1], -wp[2]);
    wheelPivot.add(wheelMesh);

    cadRig.root = root;
    cadRig.coxaPivot = coxaPivot;
    cadRig.femurPivot = femurPivot;
    cadRig.tibiaPivot = tibiaPivot;
    cadRig.wheelPivot = wheelPivot;
    cadRig.femurAxis = new THREE.Vector3(...rig.femur.axis).normalize();
    cadRig.tibiaAxis = new THREE.Vector3(...rig.tibia.axis).normalize();
    cadRig.wheelAxis = new THREE.Vector3(...rig.wheel.axis).normalize();
    cadRig.ready = true;
    updateCadAngles();
  } catch {}

  let wheelSpin = 0;
  function animate() {
    requestAnimationFrame(animate);
    if (cadRig.ready && (state.motorDir === "fwd" || state.motorDir === "rev")) {
      const sign = state.motorDir === "fwd" ? 1 : -1;
      wheelSpin += sign * (0.06 + (state.motorSpeed / 255) * 0.16);
      cadRig.wheelPivot.quaternion.setFromAxisAngle(cadRig.wheelAxis, wheelSpin);
    }
    renderer.render(scene, camera);
  }
  animate();
}

function syncConnectionUi(statusRes) {
  state.mockWebcam = Boolean(statusRes.mock_webcam);
  state.mcuLive = Boolean(statusRes.mcu_live);

  const mockBtn = document.getElementById("mockBtn");
  if (mockBtn) mockBtn.textContent = state.mockWebcam ? "Cam: Webcam" : "Cam: ESP32";

  const mcuBtn = document.getElementById("mcuBtn");
  if (mcuBtn) {
    mcuBtn.textContent = state.mcuLive ? "MCU: Live" : "MCU: Mock";
    mcuBtn.classList.toggle("btn-live", state.mcuLive);
  }

  const camLed = document.getElementById("camLed");
  if (camLed) {
    camLed.classList.toggle("online", Boolean(statusRes.cam_online));
    camLed.classList.toggle("offline", !statusRes.mock_webcam && !statusRes.cam_online);
  }

  const mcuLed = document.getElementById("mcuLed");
  if (mcuLed) {
    mcuLed.classList.toggle("online", Boolean(statusRes.mcu_online));
    mcuLed.classList.toggle("offline", state.mcuLive && !statusRes.mcu_online);
  }

  const camDisp = document.getElementById("hudCamIp");
  const mcuDisp = document.getElementById("hudMcuIp");
  if (camDisp && statusRes.cam_ip) camDisp.textContent = statusRes.cam_ip;
  if (mcuDisp && statusRes.mcu_ip) mcuDisp.textContent = statusRes.mcu_ip;
}

async function pollStatusAndSnaps() {
  try {
    const [statusRes, snapsRes] = await Promise.all([
      fetch("/api/status").then((r) => r.json()),
      fetch("/api/snaps").then((r) => r.json()),
    ]);

    document.getElementById("fpsCount").textContent = statusRes.fps;
    syncConnectionUi(statusRes);

    const logEl = document.getElementById("espLog");
    const wasBottom = logEl.scrollHeight - logEl.scrollTop <= logEl.clientHeight + 24;
    logEl.textContent = "";
    statusRes.logs.forEach((line) => {
      const row = document.createElement("div");
      row.textContent = line;
      logEl.appendChild(row);
    });
    if (wasBottom) logEl.scrollTop = logEl.scrollHeight;

    const snapsKey = snapsRes.snaps.join("|");
    if (snapsKey !== state.lastSnapsKey) {
      state.lastSnapsKey = snapsKey;
      const grid = document.getElementById("snapsGrid");
      document.getElementById("snapCount").textContent = `${snapsRes.snaps.length} snaps`;
      grid.textContent = "";
      snapsRes.snaps.forEach((name) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "snap-card";
        const img = document.createElement("img");
        img.src = `/snaps/${encodeURIComponent(name)}`;
        img.alt = name;
        const caption = document.createElement("div");
        caption.className = "mono";
        caption.textContent = name;
        btn.append(img, caption);
        btn.addEventListener("click", () => {
          document.getElementById("modalTitle").textContent = name;
          document.getElementById("modalImg").src = `/snaps/${encodeURIComponent(name)}`;
          document.getElementById("snapModal").classList.remove("hidden");
        });
        grid.appendChild(btn);
      });
    }
  } catch {}
}

window.addEventListener("DOMContentLoaded", async () => {
  await loadParts();
  initThreeCad();

  setInterval(() => {
    const el = document.getElementById("hudTime");
    if (el) el.textContent = new Date().toLocaleTimeString("en-GB", { hour12: false });
  }, 1000);

  // 3-DOF Servo sliders (friend's throttled oninput + exact onchange mechanics)
  ["coxaSlider", "femurSlider", "tibiaSlider"].forEach((id) => {
    const slider = document.getElementById(id);
    if (!slider) return;
    const joint = slider.dataset.joint;
    slider.addEventListener("input", () => slideServo(joint, slider.value));
    slider.addEventListener("change", () => commitServo(joint, slider.value));
  });

  document.getElementById("centerBtn").addEventListener("click", centerAll);

  // N20 Wheel Motor Speed + Hold-to-run Forward / Stop / Reverse
  const speedSlider = document.getElementById("speedSlider");
  speedSlider.addEventListener("input", () => updateSpeed(speedSlider.value, false));
  speedSlider.addEventListener("change", () => updateSpeed(speedSlider.value, true));

  const fwdBtn = document.getElementById("fwdBtn");
  const revBtn = document.getElementById("revBtn");
  const stopBtn = document.getElementById("stopBtn");

  [[fwdBtn, "fwd"], [revBtn, "rev"]].forEach(([btn, dir]) => {
    btn.addEventListener("contextmenu", (e) => e.preventDefault());
    btn.addEventListener("pointerdown", (e) => motorStart(e, dir, btn));
    btn.addEventListener("pointerup", (e) => motorStop(e));
    btn.addEventListener("pointerleave", (e) => motorStop(e));
    btn.addEventListener("pointercancel", (e) => motorStop(e));
  });
  stopBtn.addEventListener("click", (e) => motorStop(e, stopBtn));
  window.addEventListener("blur", () => {
    if (state.motorActive) motorStop();
  });

  // YOLO Snap button
  const snapBtn = document.getElementById("snapBtn");
  snapBtn.addEventListener("click", () => {
    triggerRipple(snapBtn);
    sendCmd({ type: "snap" });
  });

  // Clean screen & Fullscreen
  document.getElementById("cleanBtn").addEventListener("click", () => {
    state.cleanScreen = !state.cleanScreen;
    document.getElementById("cockpit").classList.toggle("cockpit-clean", state.cleanScreen);
  });

  document.getElementById("fullscreenBtn").addEventListener("click", () => {
    const c = document.getElementById("cockpit");
    if (!document.fullscreenElement) c.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  });

  // ESP32 Connect & Mode Toggles
  document.getElementById("connectBtn").addEventListener("click", async () => {
    const cam_ip = document.getElementById("camIpInput").value.trim();
    const mcu_ip = document.getElementById("mcuIpInput").value.trim();
    const res = await fetch("/api/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cam_ip,
        mcu_ip,
        mock_webcam: state.mockWebcam,
        mcu_live: state.mcuLive,
        probe: true,
      }),
    }).then((r) => r.json()).catch(() => null);
    if (res) {
      setCmdStatus(`CAM:${res.cam_online ? "OK" : "WAIT"} MCU:${res.mcu_online ? "OK" : "OFF"}`, res.mcu_online);
      const streamEl = document.getElementById("streamFeed");
      if (streamEl) streamEl.src = `/video_feed?t=${Date.now()}`;
      pollStatusAndSnaps();
    }
  });

  document.getElementById("mockBtn").addEventListener("click", async () => {
    state.mockWebcam = !state.mockWebcam;
    await fetch("/api/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mock_webcam: state.mockWebcam }),
    });
    const streamEl = document.getElementById("streamFeed");
    if (streamEl) streamEl.src = `/video_feed?t=${Date.now()}`;
    pollStatusAndSnaps();
  });

  document.getElementById("mcuBtn").addEventListener("click", async () => {
    state.mcuLive = !state.mcuLive;
    await fetch("/api/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mcu_live: state.mcuLive }),
    });
    pollStatusAndSnaps();
  });

  document.getElementById("roadmapUpload").addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (!f) return;
    document.getElementById("roadmapDefault").classList.add("hidden");
    const img = document.getElementById("roadmapImg");
    img.src = URL.createObjectURL(f);
    img.classList.remove("hidden");
  });

  document.getElementById("closeModalBtn").addEventListener("click", () =>
    document.getElementById("snapModal").classList.add("hidden")
  );

  // Non-movement utility shortcuts only (Q Snap, R Center, C Clean, F Fullscreen)
  window.addEventListener("keydown", (e) => {
    if (["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) return;
    const k = e.key.toLowerCase();
    if (k === "q") snapBtn.click();
    else if (k === "r") centerAll();
    else if (k === "c") document.getElementById("cleanBtn").click();
    else if (k === "f") document.getElementById("fullscreenBtn").click();
  });

  setInterval(pollStatusAndSnaps, 1500);
  pollStatusAndSnaps();
});
