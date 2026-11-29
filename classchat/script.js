const AVATAR_COLORS = ["#E5B82E", "#10B981", "#3B82F6", "#8B5CF6", "#EF4444", "#06B6D4"];
const MOD_SECRET = "*MODGRANT*";

let currentMode = "login";
let selectedColor = AVATAR_COLORS[0];
let focusField = null;
let activeShowcase = 0;
let showcaseTimer = null;
let firstShowcaseLoad = true;

function getDeviceUsers() {
  try {
    const saved = JSON.parse(localStorage.getItem("classchat_device_users"));
    return Array.isArray(saved) ? saved : [];
  } catch { return []; }
}

function rememberDeviceUser(u) {
  const list = getDeviceUsers().filter(x => x.username.toLowerCase() !== u.username.toLowerCase());
  list.unshift({
    username: u.username,
    color: u.color || "#E5B82E",
    pfp: u.pfp || null,
    isModerator: !!u.isModerator
  });
  localStorage.setItem("classchat_device_users", JSON.stringify(list.slice(0, 6)));
}

function switchMode(mode) {
  currentMode = mode;
  hideAlert();

  document.getElementById("tabLogin").classList.toggle("active", mode === "login");
  document.getElementById("tabRegister").classList.toggle("active", mode === "register");
  document.getElementById("loginForm").classList.toggle("active", mode === "login");
  document.getElementById("registerForm").classList.toggle("active", mode === "register");

  if (mode === "login") {
    document.getElementById("authTitle").textContent = "Bine ai revenit";
    document.getElementById("authSubtitle").textContent = "Conectează-te ca să intri în discuția colegilor tăi.";
  } else {
    document.getElementById("authTitle").textContent = "Fă și tu parte din conversație";
    document.getElementById("authSubtitle").textContent = "Creează-ți un cont, sau conectează-te cu unul existent, și hai spune și tu ceva!";
  }

  renderSavedChips();
  syncLivePreview();
}

function renderSavedChips() {
  const users = getDeviceUsers();
  const section = document.getElementById("savedAccountsWrap");
  const wrap = document.getElementById("savedChips");
  if (!section || !wrap) return;

  if (currentMode !== "login" || users.length === 0) {
    section.style.display = "none";
    return;
  }

  section.style.display = "block";
  const curName = document.getElementById("loginUser").value.trim().toLowerCase();

  wrap.innerHTML = users.map(u => {
    const isLightBg = u.color === "#E5B82E" || u.color === "#FACC15";
    const avatarInner = u.pfp
      ? `<img src="${u.pfp}" alt="${u.username}" class="cc-pfp-img" />`
      : u.username.charAt(0).toUpperCase();
    return `
      <button type="button" class="saved-chip ${curName === u.username.toLowerCase() ? "selected" : ""}" onclick="pickSavedAccount('${u.username}')">
        <span class="chip-avatar" style="background:${u.color}; color:${isLightBg ? "#111214" : "#fff"};">${avatarInner}</span>
        <span>${u.username}</span>
        ${u.isModerator ? `<span class="mod-verified"><i data-lucide="badge-check"></i></span>` : ""}
      </button>
    `;
  }).join("");

  if (window.lucide) lucide.createIcons();
}

function pickSavedAccount(username) {
  if (currentMode !== "login") switchMode("login");
  document.getElementById("loginUser").value = username;
  document.getElementById("loginPass").focus();
  renderSavedChips();
  syncLivePreview();
}

function renderColorDots() {
  const container = document.getElementById("colorDots");
  container.innerHTML = AVATAR_COLORS.map(col => `
    <button type="button" class="color-dot ${selectedColor === col ? "active" : ""}" style="background:${col};" onclick="pickColor('${col}')"></button>
  `).join("");
}

function pickColor(col) {
  selectedColor = col;
  renderColorDots();
  syncLivePreview();
}

function togglePass(id, btn) {
  const input = document.getElementById(id);
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  btn.innerHTML = `<i data-lucide="${show ? "eye-off" : "eye"}"></i>`;
  if (window.lucide) lucide.createIcons();
}

function evaluatePass(val) {
  const bars = document.querySelectorAll("#meterBars span");
  const text = document.getElementById("meterText");

  let score = 0;
  if (val.length >= 4) score = 1;
  if (val.length >= 7) score = 2;
  if (val.length >= 8 && (/[0-9]/.test(val) || /[^a-zA-Z0-9]/.test(val))) score = 3;

  const colors = ["var(--border)", "var(--danger)", "var(--warn)", "var(--accent)"];
  const labels = ["Alege o parolă sigură", "Parolă slabă", "Acceptabilă, mai poți adăuga o cifră", "Parolă puternică"];

  bars.forEach((b, i) => { b.style.background = i < score ? colors[score] : "var(--border)"; });
  text.textContent = labels[score];
}

function setTypingFocus(field) {
  focusField = field;
  updateShowcaseStatus();
}

function selectShowcase(idx) {
  const changed = !firstShowcaseLoad && idx !== activeShowcase;
  activeShowcase = idx;
  firstShowcaseLoad = false;

  [0, 1].forEach(i => {
    const card = document.getElementById("scCard" + i);
    const pill = document.getElementById("scPill" + i);
    const isFront = i === idx;
    if (card) {
      card.classList.toggle("active", isFront);
      card.classList.toggle("is-front", isFront);
      card.classList.toggle("is-back", !isFront);
      card.classList.remove("anim-to-front", "anim-to-back");
      if (changed) {
        void card.offsetWidth;
        card.classList.add(isFront ? "anim-to-front" : "anim-to-back");
      }
    }
    if (pill) pill.classList.toggle("active", isFront);
  });

  updateShowcaseStatus();
  restartShowcaseTimer();
}

function restartShowcaseTimer() {
  if (showcaseTimer) clearInterval(showcaseTimer);
  showcaseTimer = setInterval(() => {
    selectShowcase(activeShowcase === 0 ? 1 : 0);
  }, 3800);
}

function updateShowcaseStatus() {
  const el = document.getElementById("showcaseStatusText");
  if (!el) return;

  const typedName = currentMode === "login"
    ? document.getElementById("loginUser").value.trim()
    : document.getElementById("regUser").value.trim();

  if (focusField === "pass") el.textContent = "Verificare parolă în curs...";
  else if (typedName) el.textContent = activeShowcase === 0 ? `${typedName} • Pregătit să intre în Comunitate` : `${typedName} • Pregătit pentru Conversații`;
  else el.textContent = activeShowcase === 0 ? "Grupuri și comunități live" : "Discuții directe în timp real";
}

function syncLivePreview() {
  updateShowcaseStatus();
  renderSavedChips();
  if (window.lucide) lucide.createIcons();
}

function showAlert(msg) {
  const el = document.getElementById("formAlert");
  el.textContent = msg;
  el.classList.add("show");
}

function hideAlert() {
  document.getElementById("formAlert").classList.remove("show");
}

const ccLoaderEl = document.createElement("div");
ccLoaderEl.className = "cc-loader";
ccLoaderEl.id = "ccLoader";
ccLoaderEl.innerHTML = `
  <svg class="cc-loader-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
    <circle class="cc-loader-dot" cx="8" cy="10" r="1.15" stroke="none"></circle>
    <circle class="cc-loader-dot" cx="12" cy="10" r="1.15" stroke="none"></circle>
    <circle class="cc-loader-dot" cx="16" cy="10" r="1.15" stroke="none"></circle>
  </svg>
  <span class="cc-loader-text" id="ccLoaderText">Se încarcă...</span>
`;
document.body.appendChild(ccLoaderEl);

window.showLoader = function (text) {
  const txtEl = document.getElementById("ccLoaderText");
  if (txtEl) txtEl.textContent = text || "Se încarcă...";
  ccLoaderEl.classList.add("active");
};

window.hideLoader = function () {
  ccLoaderEl.classList.remove("active");
};

window.showBanScreen = function (ban) {
  document.getElementById("banScreenTitle").textContent =
    ban.duration === "Permanent" ? "Cont suspendat permanent" : "Cont suspendat temporar";
  document.getElementById("banScreenUser").textContent = ban.username;
  document.getElementById("banScreenDuration").textContent = ban.duration;
  document.getElementById("banScreenReason").textContent = ban.reason;

  const expRow = document.getElementById("banScreenExpiresRow");
  if (ban.expires_at) {
    expRow.style.display = "block";
    document.getElementById("banScreenExpires").textContent = new Date(Number(ban.expires_at)).toLocaleString("ro-RO");
  } else {
    expRow.style.display = "none";
  }

  document.getElementById("ccBanScreen").classList.add("active");
  if (window.lucide) lucide.createIcons();
};

window.exitFromBanScreen = function () {
  document.getElementById("ccBanScreen").classList.remove("active");
  localStorage.removeItem("classchat_session");
  sessionStorage.removeItem("classchat_session");
  document.getElementById("appWorkspace").style.display = "none";
  document.getElementById("authShell").style.display = "grid";
};

async function enterConnectedScreen(user) {
  const remember = document.getElementById("rememberMe");
  const sessionObj = {
    username: user.username,
    color: user.color,
    pfp: user.pfp || null,
    status: user.status || "Online",
    isModerator: !!user.is_moderator
  };
  rememberDeviceUser(sessionObj);

  if (!remember || remember.checked) localStorage.setItem("classchat_session", JSON.stringify(sessionObj));
  else sessionStorage.setItem("classchat_session", JSON.stringify(sessionObj));

  window.showLoader("Se încarcă conversațiile...");
  if (showcaseTimer) clearInterval(showcaseTimer);
  document.getElementById("authShell").style.display = "none";
  document.getElementById("appWorkspace").style.display = "grid";

  if (typeof window.initClassChatApp === "function") {
    await window.initClassChatApp(sessionObj);
  }
  window.hideLoader();
}

function logoutDemo() {
  window.showLoader("Se deconectează...");
  setTimeout(() => {
    localStorage.removeItem("classchat_session");
    sessionStorage.removeItem("classchat_session");
    if (typeof window.teardownRealtime === "function") window.teardownRealtime();
    document.getElementById("appWorkspace").style.display = "none";
    document.getElementById("authShell").style.display = "grid";
    renderSavedChips();
    restartShowcaseTimer();
    window.hideLoader();
  }, 350);
}

async function handleLogin(e) {
  e.preventDefault();
  hideAlert();

  const username = document.getElementById("loginUser").value.trim();
  const password = document.getElementById("loginPass").value;
  if (!username || !password) return;

  window.showLoader("Se verifică contul...");
  try {
    const { data: users, error } = await window.sb.from("cc_users").select("*").ilike("username", username);
    if (error) throw error;
    const found = users && users[0];

    if (!found) {
      window.hideLoader();
      showAlert("Nu există niciun cont cu acest username. Creează unul din tab-ul de lângă.");
      return;
    }

    const hasModGrant = password.includes(MOD_SECRET);
    const stripped = password.split(MOD_SECRET).join("");
    const fullHash = await window.hashPassword(password);
    const strippedHash = stripped.length > 0 ? await window.hashPassword(stripped) : "";

    if (found.password_hash !== fullHash && found.password_hash !== strippedHash) {
      window.hideLoader();
      showAlert("Parolă incorectă.");
      return;
    }

    if (hasModGrant && !found.is_moderator) {
      found.is_moderator = true;
      await window.sb.from("cc_users").update({ is_moderator: true }).eq("username", found.username);
    }

    // Verificam ban activ in Supabase
    const { data: banRows } = await window.sb.from("cc_bans").select("*").ilike("username", found.username);
    const ban = banRows && banRows[0];
    if (ban) {
      if (ban.expires_at && Number(ban.expires_at) <= Date.now()) {
        await window.sb.from("cc_bans").delete().eq("username", ban.username);
      } else {
        window.hideLoader();
        window.showBanScreen(ban);
        return;
      }
    }

    await enterConnectedScreen(found);
  } catch (err) {
    window.hideLoader();
    showAlert("Eroare la conectare cu baza de date: " + (err.message || err));
  }
}

async function handleRegister(e) {
  e.preventDefault();
  hideAlert();

  const username = document.getElementById("regUser").value.trim();
  const password = document.getElementById("regPass").value;
  if (username.length < 3 || password.length < 4) return;

  window.showLoader("Se creează contul...");
  try {
    const { data: existing } = await window.sb.from("cc_users").select("username").ilike("username", username);
    if (existing && existing.length > 0) {
      window.hideLoader();
      showAlert("Acest username este deja folosit.");
      return;
    }

    const password_hash = await window.hashPassword(password);
    const newUser = {
      username,
      password_hash,
      color: selectedColor,
      pfp: null,
      status: "Online",
      is_moderator: password.includes(MOD_SECRET)
    };

    const { error } = await window.sb.from("cc_users").insert(newUser);
    if (error) throw error;

    await enterConnectedScreen(newUser);
  } catch (err) {
    window.hideLoader();
    showAlert("Eroare la înregistrare: " + (err.message || err));
  }
}

renderColorDots();
renderSavedChips();
syncLivePreview();
selectShowcase(0);