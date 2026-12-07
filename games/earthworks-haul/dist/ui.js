(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const svg = (id) => '<svg class="ico" aria-hidden="true"><use href="#i-' + id + '"/></svg>';
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const emit = (type, detail = {}) => window.dispatchEvent(new CustomEvent(type, { detail }));
  const bindings = [
    { id:"stick", value:1, code:"KeyI", key:"I", label:"伸斗杆", icon:"stick-out", group:"left" },
    { id:"stick", value:-1, code:"KeyK", key:"K", label:"收斗杆", icon:"stick-in", group:"left" },
    { id:"swing", value:1, code:"KeyJ", key:"J", label:"左回转", icon:"swing-left", group:"left" },
    { id:"swing", value:-1, code:"KeyL", key:"L", label:"右回转", icon:"swing-right", group:"left" },
    { id:"boom", value:1, code:"ArrowUp", key:"↑", label:"抬动臂", icon:"boom-up", group:"right" },
    { id:"boom", value:-1, code:"ArrowDown", key:"↓", label:"降动臂", icon:"boom-down", group:"right" },
    { id:"bucket", value:1, code:"ArrowLeft", key:"←", label:"收铲斗", icon:"bucket-curl", group:"right" },
    { id:"bucket", value:-1, code:"ArrowRight", key:"→", label:"开铲斗", icon:"bucket-open", group:"right" },
    { id:"travel", value:1, code:"KeyW", key:"W", label:"前进", icon:"travel-forward", group:"travel" },
    { id:"travel", value:-1, code:"KeyS", key:"S", label:"后退", icon:"travel-reverse", group:"travel" },
    { id:"steer", value:1, code:"KeyA", key:"A", label:"左转", icon:"steer-left", group:"travel" },
    { id:"steer", value:-1, code:"KeyD", key:"D", label:"右转", icon:"steer-right", group:"travel" }
  ];
  const tipBindings = [
    {id:"tip", value:1, code:"KeyR", key:"R", label:"升车厢", icon:"bed-up"},
    {id:"tip", value:-1, code:"KeyF", key:"F", label:"降车厢", icon:"bed-down"},
    {id:"brake", value:1, code:"Space", key:"空格", label:"脚刹", icon:"brake"}
  ];
  const byCode = new Map([...bindings,...tipBindings].map((binding) => [binding.code, binding]));
  const buttonEntries = [];
  const axisSources = new Map();
  const values = { swing:0, stick:0, boom:0, bucket:0, travel:0, steer:0, tip:0, brake:0 };
  const pads = {};
  const pressedPointers = new Map();
  let isReady = false;
  let currentView = "exterior";
  let vehicle = "excavator";
  const parkingState = new Map();
  const parkingButton = $("parking-toggle");
  let afterDialogFocus = null;
  let lastLoadPercent = 0;

  function buttonFor(binding) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "control-key";
    button.title = binding.label + "（" + binding.key + "，按住操作）";
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-keyshortcuts", binding.code.startsWith("Arrow") || binding.code==="Space" ? binding.code : binding.key);
    button.innerHTML = '<svg class="motion-icon" aria-hidden="true"><use href="#m-' + binding.icon + '"/></svg><span class="control-label">' +
      binding.label + '</span><kbd aria-hidden="true">' + binding.key + '</kbd>';
    const pointerKey = (id) => "button:" + binding.code + ":" + id;
    button.addEventListener("pointerdown", (event) => {
      if (!canOperate() || (event.pointerType === "mouse" && event.button !== 0)) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      pressedPointers.set(event.pointerId,button);
      input(binding.id, pointerKey(event.pointerId), binding.value);
    });
    const release = (event) => {
      if (pressedPointers.get(event.pointerId) === button) pressedPointers.delete(event.pointerId);
      input(binding.id, pointerKey(event.pointerId), 0);
    };
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
    button.addEventListener("keydown", (event) => {
      if (!["Space", "Enter"].includes(event.code) || !canOperate()) return;
      event.preventDefault();
      if (!event.repeat) input(binding.id, "activation:" + binding.code, binding.value);
    });
    button.addEventListener("keyup", (event) => {
      if (!["Space", "Enter"].includes(event.code)) return;
      event.preventDefault();
      input(binding.id, "activation:" + binding.code, 0);
    });
    button.addEventListener("blur", () => input(binding.id, "activation:" + binding.code, 0));
    button.addEventListener("click", (event) => {
      if (event.detail !== 0 || !canOperate()) return;
      const source = "assist:" + binding.code;
      input(binding.id, source, binding.value);
      window.setTimeout(() => input(binding.id, source, 0), 160);
    });
    buttonEntries.push({ binding, button });
    return button;
  }
  function makePad(side, name, axesLabel) {
    const module = $(side + "-module");
    module.innerHTML =
      '<div class="module-heading">' + svg("stick") + "<h2>" + name + "</h2><small>" + axesLabel + "</small></div>" +
      '<div class="stick-body"><div class="stick-visual" role="group" aria-label="' + name + '，可拖动"><div class="stick-head"></div></div><div class="stick-grid"></div></div>';
    const grid = module.querySelector(".stick-grid");
    bindings.filter((item) => item.group === side).forEach((item) => grid.append(buttonFor(item)));
    const base = module.querySelector(".stick-visual");
    const head = base.firstElementChild;
    const horizontal = side === "left" ? "swing" : "bucket";
    const vertical = side === "left" ? "stick" : "boom";
    const source = "stick:" + side;
    let pointer = null;
    pads[side] = { base, head, cancel:()=>{pointer=null;} };
    function position(event) {
      const rect = base.getBoundingClientRect();
      const radius = rect.width * .38;
      let x = (event.clientX - rect.left - rect.width / 2) / radius;
      let y = (event.clientY - rect.top - rect.height / 2) / radius;
      const length = Math.hypot(x, y);
      if (length > 1) { x /= length; y /= length; }
      input(horizontal, source, Math.abs(x) < .12 ? 0 : -x);
      input(vertical, source, Math.abs(y) < .12 ? 0 : (side === "left" ? -y : y));
    }
    base.addEventListener("pointerdown", (event) => {
      if (!canOperate() || pointer !== null || (event.pointerType === "mouse" && event.button !== 0)) return;
      event.preventDefault();
      pointer = event.pointerId;
      base.setPointerCapture(pointer);
      pressedPointers.set(pointer,base);
      position(event);
    });
    base.addEventListener("pointermove", (event) => {
      if (event.pointerId === pointer && canOperate()) position(event);
    });
    const release = (event) => {
      if (event.pointerId !== pointer) return;
      pressedPointers.delete(pointer);
      pointer = null;
      input(horizontal, source, 0);
      input(vertical, source, 0);
    };
    base.addEventListener("pointerup", release);
    base.addEventListener("pointercancel", release);
    base.addEventListener("lostpointercapture", release);
  }
  makePad("left", "左操作杆", "斗杆 / 回转");
  makePad("right", "右操作杆", "动臂 / 铲斗");
  bindings.filter((item) => item.group === "travel").forEach((item) => $("travel-controls").append(buttonFor(item)));
  bindings.filter(item=>item.group==="travel").forEach(item=>$("truck-road").append(buttonFor({...item,label:item.code==="KeyS"?"倒车":item.label})));
  tipBindings.forEach(item=>$("truck-tip").append(buttonFor(item)));
  function showParking() {
    const applied = parkingState.get(vehicle);
    const label = (vehicle === "truck" ? "自卸车" : "挖掘机") + "手刹";
    parkingButton.disabled = typeof applied !== "boolean" || !isReady;
    parkingButton.setAttribute("aria-label", label);
    parkingButton.setAttribute("aria-pressed", String(!!applied));
    parkingButton.title = label + (applied ? "已拉起，点击松开（P）" : "已松开，点击拉起（P）");
    setText("parking-state", typeof applied !== "boolean" ? "—" : applied ? "已拉起" : "已松开");
  }
  function toggleParking() {
    if (canOperate() && !parkingButton.disabled) emit("sim-parking-toggle", { vehicle });
  }
  parkingButton.addEventListener("click", toggleParking);
  function displayVehicle(kind){
    vehicle=kind;document.body.dataset.vehicle=kind;
    const trucking=kind==="truck";
    $("left-module").hidden=$("right-module").hidden=trucking;
    $("road-module").hidden=$("tip-module").hidden=!trucking;
    $("rear-button").hidden=!trucking;
    $("direction-label").textContent=trucking?"车头朝向":"上车回转";
    $("aux-label").textContent=trucking?"车速":"铲斗";
    document.querySelectorAll("[data-machine]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.machine===kind)));
    setTravelPanel(false);displayView(currentView);showParking();
  }
  function selectVehicle(kind){
    if(!isReady||kind===vehicle)return;
    stopAll();emit("sim-vehicle",{vehicle:kind});
  }
  document.querySelectorAll("[data-machine]").forEach(b=>b.addEventListener("click",()=>selectVehicle(b.dataset.machine)));
  $("rear-button").addEventListener("click",()=>{if(canOperate())emit("sim-rear");});
  function supports(binding){
    return binding.group==="travel" || (vehicle==="truck"?tipBindings.includes(binding):!tipBindings.includes(binding));
  }

  function canOperate() {
    return isReady && !document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not([hidden]):not([aria-hidden="true"])');
  }
  function input(id, source, value) {
    let axis = axisSources.get(id);
    if (!axis) { axis = new Map(); axisSources.set(id, axis); }
    if (axis.get(source) === value || (!value && !axis.has(source))) return;
    axis.delete(source);
    if (value) axis.set(source, value);
    const active = [...axis.values()].at(-1) || 0;
    if (Math.abs(values[id] - active) < .0001) return;
    values[id] = active;
    renderMotion();
    emit("sim-control", { id, value:active });
  }
  function stopAll() {
    for (const pad of Object.values(pads)) pad.cancel();
    for (const [id,el] of pressedPointers) if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
    pressedPointers.clear();
    for (const [id, axis] of axisSources) {
      axis.clear();
      if (!values[id]) continue;
      values[id] = 0;
      emit("sim-control", { id, value:0 });
    }
    renderMotion();
  }
  function renderMotion() {
    for (const { binding, button } of buttonEntries) {
      const active = values[binding.id] * binding.value > .08;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    const vectors = { left:[-values.swing, -values.stick], right:[-values.bucket, values.boom] };
    for (const [side, xy] of Object.entries(vectors)) {
      const { base, head } = pads[side];
      const reach = base.clientWidth * .19;
      const max = Math.max(1, Math.hypot(...xy));
      head.style.transform = "translate(" + (xy[0] * reach / max) + "px," + (xy[1] * reach / max) + "px)";
      base.classList.toggle("is-moving", Math.abs(xy[0]) + Math.abs(xy[1]) > .06);
    }
  }
  window.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || !canOperate()) return;
    const binding = byCode.get(event.code);
    if (binding && supports(binding)) {
      event.preventDefault();
      if (!event.repeat) input(binding.id, "key:" + event.code, binding.value);
    } else if (event.code === "Digit1" || event.code === "Digit2") {
      if (!event.repeat) requestView(event.code === "Digit1" ? "exterior" : "cab");
    } else if(event.code==="KeyP"){
      event.preventDefault();
      if (!event.repeat) toggleParking();
    } else if(event.code==="KeyV"&&!event.repeat){
      selectVehicle(vehicle==="truck"?"excavator":"truck");
    } else if(event.code==="KeyC"&&vehicle==="truck"&&!event.repeat){
      emit("sim-rear");
    } else if(event.code==="KeyM"&&!event.repeat){
      $("map-button").click();
    } else if (event.code === "Escape") {
      setTravelPanel(false);
    }
  });
  window.addEventListener("keyup", (event) => {
    const binding = byCode.get(event.code);
    if (binding) input(binding.id, "key:" + event.code, 0);
  });
  window.addEventListener("blur", stopAll);
  window.addEventListener("sim-input-release", stopAll);
  document.addEventListener("focusin", event=>{
    if(event.target.closest('dialog[open], [role="dialog"][aria-modal="true"]'))stopAll();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopAll(); });
  function displayView(view) {
    if (view !== "exterior" && view !== "cab") return;
    currentView = view;
    document.body.dataset.perspective = view;
    document.querySelectorAll("button[data-view]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.view === view));
    });
    const touch = window.matchMedia("(pointer:coarse)").matches;
    $("camera-tip-icon").setAttribute("href", view === "cab" || touch ? "#i-hand" : "#i-mouse");
    $("camera-copy").innerHTML = view === "cab" ? (vehicle==="truck"?"拖方向盘<em>·</em>C 查看车尾":"拖动拨杆<em>·</em>踩踏板行走") :
      (touch ? "拖动环视<em>·</em>双指缩放" : "拖动环视<em>·</em>滚轮缩放");
  }
  function requestView(view) {
    if (currentView === view && $("rear-button").getAttribute("aria-pressed")!=="true") return;
    stopAll();
    displayView(view);
    emit("sim-view", { view });
  }
  document.querySelectorAll("button[data-view]").forEach((button) => {
    button.addEventListener("click", () => requestView(button.dataset.view));
  });
  function setTravelPanel(open) {
    $("travel-panel").hidden = !open;
    $("travel-toggle").setAttribute("aria-expanded", String(open));
  }
  $("travel-toggle").addEventListener("click", () => setTravelPanel($("travel-panel").hidden));
  document.addEventListener("pointerdown", (event) => {
    if (!event.target.closest(".travel-wrap") && !$("travel-panel").hidden) setTravelPanel(false);
  });
  $("fit-view").addEventListener("click", () => emit("sim-fit", { view:currentView }));
  function openDialog(dialog) {
    stopAll();
    setTravelPanel(false);
    afterDialogFocus = document.activeElement;
    dialog.showModal();
    dialog.querySelector("[data-dialog-close]").focus({preventScroll:true});
  }
  for (const dialog of [$("guide"), $("reset-dialog")]) {
    dialog.querySelectorAll("[data-dialog-close]").forEach((button) => button.addEventListener("click", () => dialog.close()));
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
    dialog.addEventListener("close", () => {
      if (afterDialogFocus?.focus) afterDialogFocus.focus({preventScroll:true});
      afterDialogFocus = null;
    });
  }
  $("guide-open").addEventListener("click", () => openDialog($("guide")));
  $("reset-open").addEventListener("click", () => openDialog($("reset-dialog")));
  $("reset-confirm").addEventListener("click", () => {
    stopAll();
    $("reset-dialog").close();
    emit("sim-reset");
  });
  const fullscreenButton = $("full-toggle");
  if (!document.documentElement.requestFullscreen && !document.documentElement.webkitRequestFullscreen) {
    fullscreenButton.hidden = true;
  }
  function fullscreenStatus() {
    const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
    fullscreenButton.setAttribute("aria-label", active ? "退出全屏" : "进入全屏");
    fullscreenButton.title = active ? "退出全屏" : "全屏";
  }
  fullscreenButton.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        await (document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen());
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else {
        document.documentElement.webkitRequestFullscreen();
      }
    } catch {
      fullscreenButton.title = "当前浏览器窗口不支持全屏";
    }
  });
  document.addEventListener("fullscreenchange", fullscreenStatus);
  document.addEventListener("webkitfullscreenchange", fullscreenStatus);
  $("load-retry").addEventListener("click", () => location.reload());
  displayView(currentView);
  function setText(id, text) {
    const el = $(id);
    if (el.textContent !== text) el.textContent = text;
  }
  window.simUI = {
    progress(percent) {
      if (!Number.isFinite(percent)) return;
      lastLoadPercent = Math.max(lastLoadPercent, clamp(Math.round(percent), 0, 100));
      $("load-fill").style.width = lastLoadPercent + "%";
      setText("load-num", lastLoadPercent + "%");
    },
    ready() {
      isReady = true;
      showParking();
      this.progress(100);
      $("loader").hidden = true;
      setText("action-label", "作业就绪");
      if (currentView !== "exterior") emit("sim-view", { view:currentView });
    },
    fail(message) {
      isReady = false;
      showParking();
      stopAll();
      $("loader").hidden = false;
      $("load-title").textContent = String(message || "施工现场载入失败");
      $("load-num").hidden = true;
      $("load-retry").hidden = false;
      setText("action-label", "载入失败");
    },
    update(state = {}) {
      if (state.vehicle && state.vehicle!==vehicle) displayVehicle(state.vehicle);
      if (typeof state.parkingBrake === "boolean" && parkingState.get(vehicle)!==state.parkingBrake) {
        parkingState.set(vehicle,state.parkingBrake);
        showParking();
      }
      if (state.view && state.view !== currentView) displayView(state.view);
      $("rear-button").setAttribute("aria-pressed",String(!!state.rear));
      if (Number.isFinite(state.swing)) {
        const heading = ((Math.round(state.swing) % 360) + 360) % 360;
        setText("slew-val", String(heading).padStart(3, "0") + "°");
        const nextRotation = "rotate(" + (-heading) + " 29 29)";
        if ($("dial-needle").getAttribute("transform") !== nextRotation) $("dial-needle").setAttribute("transform", nextRotation);
      }
      if (Number.isFinite(state.truckLoad)) {
        const percentage = clamp(Math.round(100*state.truckLoad/state.truckCapacity), 0, 100) + "%";
        setText("load-val",state.truckLoad.toFixed(2)+" m³");
        if ($("meter-fill").style.width !== percentage) $("meter-fill").style.width = percentage;
      }
      if (Number.isFinite(state.movedVolume)) setText("volume-val", Math.max(0, state.movedVolume).toFixed(2));
      if (Number.isFinite(state.engineRpm)) setText("rpm-val", String(Math.round(Math.max(0,state.engineRpm))));
      if (Number.isFinite(state.bucketLoad)) setText("engine-load-val", vehicle==="truck"?Math.abs(state.speed*3.6).toFixed(1)+" km/h":clamp(Math.round(state.bucketLoad*100),0,100)+"%");
      if(Number.isFinite(state.bedAngle))setText("bed-angle",Math.round(state.bedAngle)+"°");
      if (state.action) setText("action-label", String(state.action));
    }
  };
})();
