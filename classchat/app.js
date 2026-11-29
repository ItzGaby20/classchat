(function () {
  const ACCENTS = [
    { key: "gold", main: "#E5B82E", hover: "#D4A71E" },
    { key: "emerald", main: "#10B981", hover: "#059669" },
    { key: "blue", main: "#3B82F6", hover: "#2563EB" },
    { key: "orange", main: "#F97316", hover: "#EA580C" }
  ];

  let currentUser = null;
  let allUsers = [];
  let threads = {};
  let communities = [];
  let bansCache = [];
  let warningsCache = [];
  let reportsCache = [];
  let chatList = [];
  let activeChatId = null;
  let activeChannel = "general";
  let expandedComms = {};
  let addingChannelFor = null;
  let selectedCommId = null;
  let dmReply = null;
  let pendingDmImage = null;
  let openMenuMsgId = null;
  let editingMsgId = null;
  let reportContext = null;
  let activeWarnId = null;
  let rtChannel = null;

  let settings = {
    theme: "dark",
    accent: "#E5B82E",
    compact: false,
    sound: true
  };

  function makeDmKey(userA, userB) {
    return "dm:" + [userA.trim().toLowerCase(), userB.trim().toLowerCase()].sort().join("__");
  }

  function getThreadKey(chatId, channelName) {
    const chat = chatList.find(c => c.id === chatId);
    if (chat && chat.isCommunity) return `${chatId}::${channelName || "general"}`;
    return chatId;
  }

  function getOpenChatsKey() {
    return currentUser ? `classchat_open_${currentUser.username.toLowerCase()}` : "classchat_open_guest";
  }

  function getOpenChatEntries() {
    try {
      const saved = JSON.parse(localStorage.getItem(getOpenChatsKey()));
      return Array.isArray(saved) ? saved : [];
    } catch { return []; }
  }

  function saveOpenChatEntries(entries) {
    localStorage.setItem(getOpenChatsKey(), JSON.stringify(entries));
  }

  function mapMsgRow(r) {
    return {
      id: r.id,
      thread_id: r.thread_id,
      sender: r.sender,
      senderColor: r.sender_color,
      text: r.text || "",
      image: r.image || null,
      replyTo: r.reply_to || null,
      edited: !!r.edited,
      time: r.time_label || ""
    };
  }

  function mapCommRow(r) {
    const membersList = Array.isArray(r.members_list) ? r.members_list : [r.owner];
    return {
      id: r.id,
      name: r.name,
      category: r.category || "General",
      pfp: r.pfp || null,
      desc: r.description,
      fullDesc: r.description,
      createdAt: r.created_label || "",
      channels: Array.isArray(r.channels) && r.channels.length > 0 ? r.channels : ["general"],
      membersList,
      members: membersList.length,
      owner: r.owner
    };
  }

  function modBadgeHtml(isMod) {
    return isMod ? `<span class="mod-verified" data-ui-tip="Moderator"><i data-lucide="badge-check"></i></span>` : "";
  }

  function isUserMod(username) {
    const u = allUsers.find(x => x.username.toLowerCase() === (username || "").toLowerCase());
    return !!(u && u.is_moderator);
  }

  function isUserMemberOfComm(comm, username) {
    if (!username) return false;
    const low = username.toLowerCase();
    if (comm.owner && comm.owner.toLowerCase() === low) return true;
    return Array.isArray(comm.membersList) && comm.membersList.some(m => m.toLowerCase() === low);
  }

  function compressImage(file, maxSize, squareCrop, callback) {
    if (!file) return;
    if (file.type && file.type.startsWith("video/")) {
      showAppToast("Videoclipurile nu sunt suportate momentan");
      return;
    }
    if (!file.type || !file.type.startsWith("image/")) {
      showAppToast("Poți selecta doar imagini");
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");

        if (squareCrop) {
          canvas.width = maxSize;
          canvas.height = maxSize;
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, maxSize, maxSize);
        } else {
          let w = img.width;
          let h = img.height;
          if (w > maxSize || h > maxSize) {
            if (w > h) { h = Math.round((h * maxSize) / w); w = maxSize; }
            else { w = Math.round((w * maxSize) / h); h = maxSize; }
          }
          canvas.width = w;
          canvas.height = h;
          ctx.drawImage(img, 0, 0, w, h);
        }
        callback(canvas.toDataURL("image/jpeg", 0.8));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  async function fetchAllFromSupabase() {
    const [uRes, cRes, mRes, bRes, wRes, rRes] = await Promise.all([
      window.sb.from("cc_users").select("username,color,pfp,status,is_moderator"),
      window.sb.from("cc_communities").select("*").order("created_at", { ascending: false }),
      window.sb.from("cc_messages").select("*").order("id", { ascending: true }),
      window.sb.from("cc_bans").select("*"),
      window.sb.from("cc_warnings").select("*").ilike("username", currentUser.username),
      currentUser.isModerator ? window.sb.from("cc_reports").select("*").order("id", { ascending: false }) : Promise.resolve({ data: [] })
    ]);

    allUsers = uRes.data || [];
    const meDb = allUsers.find(u => u.username.toLowerCase() === currentUser.username.toLowerCase());
    if (meDb) {
      currentUser.color = meDb.color;
      currentUser.pfp = meDb.pfp;
      currentUser.status = meDb.status;
      currentUser.isModerator = !!meDb.is_moderator;
    }

    communities = (cRes.data || []).map(mapCommRow);

    threads = {};
    (mRes.data || []).forEach(row => {
      const m = mapMsgRow(row);
      if (!threads[m.thread_id]) threads[m.thread_id] = [];
      threads[m.thread_id].push(m);
    });

    const now = Date.now();
    bansCache = (bRes.data || []).filter(b => !b.expires_at || Number(b.expires_at) > now);
    warningsCache = wRes.data || [];
    reportsCache = rRes.data || [];

    rebuildChatList();
  }

  function rebuildChatList() {
    if (!currentUser) { chatList = []; return; }

    const meLower = currentUser.username.toLowerCase();
    const map = new Map();

    getOpenChatEntries().forEach(entry => {
      const reg = allUsers.find(u => u.username.toLowerCase() === entry.name.toLowerCase());
      map.set(entry.id, {
        ...entry,
        name: reg ? reg.username : entry.name,
        sub: reg && reg.status ? reg.status : "Conversație directă",
        color: reg ? reg.color : entry.color,
        pfp: reg ? reg.pfp : entry.pfp,
        isMod: reg ? !!reg.is_moderator : false
      });
    });

    Object.keys(threads).forEach(key => {
      if (!key.startsWith("dm:")) return;
      const parts = key.slice(3).split("__");
      if (parts.length !== 2 || !parts.includes(meLower)) return;

      const otherLower = parts[0] === meLower ? parts[1] : parts[0];
      if (!otherLower) return;

      const regMatch = allUsers.find(u => u.username.toLowerCase() === otherLower);
      const existing = map.get(key);

      map.set(key, {
        id: key,
        name: regMatch ? regMatch.username : (existing ? existing.name : otherLower),
        sub: regMatch && regMatch.status ? regMatch.status : "Conversație directă",
        color: regMatch ? regMatch.color : (existing ? existing.color : "#10B981"),
        pfp: regMatch ? regMatch.pfp : (existing ? existing.pfp : null),
        isMod: regMatch ? !!regMatch.is_moderator : false,
        isCommunity: false
      });
    });

    communities.forEach(c => {
      if (isUserMemberOfComm(c, currentUser.username)) {
        map.set(c.id, {
          id: c.id,
          name: c.name,
          sub: `${c.members} ${c.members === 1 ? "membru" : "membri"}`,
          pfp: c.pfp || null,
          isCommunity: true
        });
      }
    });

    chatList = Array.from(map.values());

    if (chatList.length > 0 && !chatList.some(c => c.id === activeChatId)) {
      activeChatId = chatList[0].id;
      activeChannel = "general";
    } else if (chatList.length === 0) {
      activeChatId = null;
    }
  }

  function setupRealtime() {
    window.teardownRealtime();

    rtChannel = window.sb.channel("classchat-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "cc_messages" }, (payload) => {
        if (payload.eventType === "INSERT") {
          const m = mapMsgRow(payload.new);
          if (!threads[m.thread_id]) threads[m.thread_id] = [];
          if (!threads[m.thread_id].some(x => x.id === m.id)) {
            threads[m.thread_id].push(m);
            if (currentUser && m.sender.toLowerCase() !== currentUser.username.toLowerCase()) {
              playClickSound();
            }
          }
        } else if (payload.eventType === "UPDATE") {
          const m = mapMsgRow(payload.new);
          const list = threads[m.thread_id] || [];
          const idx = list.findIndex(x => x.id === m.id);
          if (idx !== -1) list[idx] = m;
        } else if (payload.eventType === "DELETE") {
          const oldId = payload.old.id;
          Object.keys(threads).forEach(k => {
            threads[k] = threads[k].filter(x => x.id !== oldId);
          });
        }
        rebuildChatList();
        renderFriendsList();
        renderChatMessages();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cc_communities" }, async () => {
        const { data } = await window.sb.from("cc_communities").select("*").order("created_at", { ascending: false });
        communities = (data || []).map(mapCommRow);
        rebuildChatList();
        renderFriendsList();
        renderCommunities();
        renderChatMessages();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cc_users" }, async () => {
        const { data } = await window.sb.from("cc_users").select("username,color,pfp,status,is_moderator");
        allUsers = data || [];
        const me = allUsers.find(u => currentUser && u.username.toLowerCase() === currentUser.username.toLowerCase());
        if (me) {
          currentUser.isModerator = !!me.is_moderator;
          syncModeratorUI();
        }
        rebuildChatList();
        renderFriendsList();
        renderChatMessages();
        if (document.getElementById("page-users").classList.contains("active")) renderUsersDirectory();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cc_bans" }, async () => {
        const { data } = await window.sb.from("cc_bans").select("*");
        const now = Date.now();
        bansCache = (data || []).filter(b => !b.expires_at || Number(b.expires_at) > now);
        checkPendingSanctions();
        if (document.getElementById("page-mod").classList.contains("active")) renderModerationPage();
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "cc_warnings" }, (payload) => {
        const w = payload.new;
        if (currentUser && w.username.toLowerCase() === currentUser.username.toLowerCase() && !w.seen) {
          warningsCache.push(w);
          checkPendingSanctions();
        }
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "cc_reports" }, async () => {
        if (!currentUser || !currentUser.isModerator) return;
        const { data } = await window.sb.from("cc_reports").select("*").order("id", { ascending: false });
        reportsCache = data || [];
        syncModeratorUI();
        if (document.getElementById("page-reports").classList.contains("active")) renderReportsPage();
      })
      .subscribe();
  }

  window.teardownRealtime = function () {
    if (rtChannel) {
      window.sb.removeChannel(rtChannel);
      rtChannel = null;
    }
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderUserAvatarHtml(name, color, pfp) {
    if (pfp) return `<img src="${pfp}" alt="${escapeHtml(name)}" class="cc-pfp-img" />`;
    return escapeHtml((name || "U").charAt(0).toUpperCase());
  }

  function playClickSound() {
    if (!settings.sound) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(620, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(340, ctx.currentTime + 0.045);
      gain.gain.setValueAtTime(0.04, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.05);
    } catch {}
  }

  function isColorBright(hex) {
    if (!hex || !hex.startsWith("#") || hex.length < 7) return true;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 155;
  }

  function hexToRgba(hex, alpha) {
    if (!hex || !hex.startsWith("#") || hex.length < 7) return `rgba(229, 184, 46, ${alpha})`;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function applySettingsToDom() {
    if (settings.theme === "light") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", "dark");

    const customHex = settings.accent || "#E5B82E";
    const preset = ACCENTS.find(a => a.main.toLowerCase() === customHex.toLowerCase());

    document.documentElement.style.setProperty("--accent", customHex);
    document.documentElement.style.setProperty("--accent-hover", preset ? preset.hover : customHex);
    document.documentElement.style.setProperty("--accent-soft", hexToRgba(customHex, 0.14));
    document.documentElement.style.setProperty("--on-accent", isColorBright(customHex) ? "#111214" : "#FFFFFF");

    document.body.classList.toggle("compact-chat", !!settings.compact);
  }

  function loadLocalPrefs() {
    try {
      const s = JSON.parse(localStorage.getItem("classchat_app_settings"));
      if (s) settings = { ...settings, ...s };
    } catch {}
  }
  function saveSettings() { localStorage.setItem("classchat_app_settings", JSON.stringify(settings)); }

  function checkPendingSanctions() {
    if (!currentUser) return false;

    const myBan = bansCache.find(b => b.username.toLowerCase() === currentUser.username.toLowerCase());
    if (myBan && typeof window.showBanScreen === "function") {
      window.showBanScreen(myBan);
      return true;
    }

    const pendingWarn = warningsCache.find(w => !w.seen && w.username.toLowerCase() === currentUser.username.toLowerCase());
    if (pendingWarn) {
      activeWarnId = pendingWarn.id;
      document.getElementById("warnScreenUser").textContent = pendingWarn.username;
      document.getElementById("warnScreenReason").textContent = pendingWarn.reason;
      document.getElementById("ccWarnScreen").classList.add("active");
      if (window.lucide) lucide.createIcons();
    }
    return false;
  }

  window.acknowledgeWarn = async function () {
    const w = warningsCache.find(x => x.id === activeWarnId);
    if (w) {
      w.seen = true;
      await window.sb.from("cc_warnings").update({ seen: true }).eq("id", w.id);
    }
    activeWarnId = null;
    document.getElementById("ccWarnScreen").classList.remove("active");
    checkPendingSanctions();
  };

  function syncModeratorUI() {
    const isMod = !!(currentUser && currentUser.isModerator);
    const modBtn = document.getElementById("navBtnMod");
    const repBtn = document.getElementById("navBtnReports");
    if (modBtn) modBtn.style.display = isMod ? "flex" : "none";
    if (repBtn) repBtn.style.display = isMod ? "flex" : "none";

    const badge = document.getElementById("reportsBadge");
    if (badge && isMod) {
      const count = reportsCache.length;
      badge.textContent = count;
      badge.style.display = count > 0 ? "grid" : "none";
    }
  }

  window.initClassChatApp = async function (user) {
    currentUser = { ...user };
    activeChatId = null;
    activeChannel = "general";
    expandedComms = {};
    addingChannelFor = null;
    openMenuMsgId = null;
    editingMsgId = null;

    loadLocalPrefs();
    applySettingsToDom();

    await fetchAllFromSupabase();
    if (checkPendingSanctions()) return;

    updateSidebarUser();
    syncModeratorUI();
    setupRealtime();

    const sbLabels = {
      navBtnChat: "Conversații",
      navBtnCommunities: "Comunități",
      navBtnSettings: "Setări",
      navBtnMod: "Moderare",
      navBtnReports: "Raportări",
      sbUserBtn: currentUser.username || "Profil"
    };
    document.querySelectorAll(".cc-sb-btn, .cc-sb-avatar").forEach(el => {
      const label = sbLabels[el.id] || el.getAttribute("title");
      if (label) {
        el.setAttribute("data-label", label);
        el.removeAttribute("title");
      }
    });

    switchAppPage("chat");
    renderFriendsList();
    renderChatMessages();
    renderCommunities();
    renderSettingsPage();
  };

  function updateSidebarUser() {
    if (!currentUser) return;
    const av = document.getElementById("sbUserBtn");
    const letter = document.getElementById("sbAvatarLetter");
    if (currentUser.pfp) {
      letter.innerHTML = `<img src="${currentUser.pfp}" alt="${escapeHtml(currentUser.username)}" class="cc-pfp-img" />`;
      letter.style.width = "100%";
      letter.style.height = "100%";
      av.style.background = "transparent";
    } else {
      letter.textContent = currentUser.username.charAt(0).toUpperCase();
      letter.style.width = "";
      letter.style.height = "";
      av.style.background = currentUser.color || "#E5B82E";
      av.style.color = isColorBright(currentUser.color) ? "#111214" : "#fff";
    }
    av.setAttribute("data-label", currentUser.username);
  }

  window.switchAppPage = function (page) {
    ["chat", "users", "communities", "settings", "mod", "reports"].forEach(p => {
      const el = document.getElementById("page-" + p);
      if (el) el.classList.toggle("active", p === page);
    });
    document.getElementById("navBtnChat").classList.toggle("active", page === "chat" || page === "users");
    document.getElementById("navBtnCommunities").classList.toggle("active", page === "communities");
    document.getElementById("navBtnSettings").classList.toggle("active", page === "settings");
    const modBtn = document.getElementById("navBtnMod");
    const repBtn = document.getElementById("navBtnReports");
    if (modBtn) modBtn.classList.toggle("active", page === "mod");
    if (repBtn) repBtn.classList.toggle("active", page === "reports");

    if (page === "settings") renderSettingsPage();
    if (page === "communities") renderCommunities();
    if (page === "mod") renderModerationPage();
    if (page === "reports") renderReportsPage();
    if (window.lucide) lucide.createIcons();
  };

  /* === UTILIZATORI === */
  window.openUsersDirectory = async function () {
    const input = document.getElementById("usersExactSearch");
    if (input) input.value = "";
    switchAppPage("users");
    const { data } = await window.sb.from("cc_users").select("username,color,pfp,status,is_moderator");
    if (data) allUsers = data;
    renderUsersDirectory();
    if (input) input.focus();
  };

  window.closeUsersDirectory = function () { switchAppPage("chat"); };

  window.renderUsersDirectory = function () {
    const query = (document.getElementById("usersExactSearch").value || "").trim();
    const listEl = document.getElementById("usersDirList");

    const meLower = currentUser ? currentUser.username.toLowerCase() : "";
    const otherUsers = allUsers.filter(u => u.username.toLowerCase() !== meLower);

    if (otherUsers.length === 0) {
      listEl.innerHTML = `<div class="empty-pane-state" style="min-height: 220px;"><i data-lucide="users"></i><p>Nu mai există alți utilizatori înregistrați încă.</p></div>`;
      if (window.lucide) lucide.createIcons();
      return;
    }

    const matches = query === "" ? otherUsers : otherUsers.filter(u => u.username === query);
    if (matches.length === 0) {
      listEl.innerHTML = `<div class="empty-pane-state" style="min-height: 180px;"><i data-lucide="search"></i><p>Niciun utilizator cu numele exact „${escapeHtml(query)}”.</p></div>`;
      if (window.lucide) lucide.createIcons();
      return;
    }

    listEl.innerHTML = matches.map(u => {
      const col = u.color || "#10B981";
      return `
        <div class="user-dir-row">
          <div class="user-dir-info">
            <div class="friend-av" style="background:${col}; color:${isColorBright(col) ? "#111214" : "#fff"};">
              ${renderUserAvatarHtml(u.username, col, u.pfp)}
            </div>
            <div>
              <strong style="display:flex; align-items:center; gap:5px;">${escapeHtml(u.username)} ${modBadgeHtml(u.is_moderator)}</strong>
              ${u.status ? `<span>${escapeHtml(u.status)}</span>` : ""}
            </div>
          </div>
          <button type="button" class="submit-btn" style="width:auto; padding:8px 14px; font-size:0.82rem;" onclick="startDmFromDirectory('${escapeHtml(u.username)}')">
            <i data-lucide="message-square"></i> Trimite mesaj
          </button>
        </div>
      `;
    }).join("");

    if (window.lucide) lucide.createIcons();
  };

  window.startDmFromDirectory = function (targetName) {
    const reg = allUsers.find(u => u.username.toLowerCase() === targetName.toLowerCase());
    if (!reg || !currentUser) return;

    const id = makeDmKey(currentUser.username, reg.username);
    const entries = getOpenChatEntries();

    if (!entries.some(e => e.id === id)) {
      entries.unshift({
        id,
        name: reg.username,
        sub: reg.status || "Conversație directă",
        color: reg.color || "#10B981",
        pfp: reg.pfp || null,
        isCommunity: false
      });
      saveOpenChatEntries(entries);
    }

    if (!threads[id]) threads[id] = [];
    rebuildChatList();
    switchAppPage("chat");
    selectFriend(id);
  };

  /* === ACCORDION COMUNITATE & CONVERSATII === */
  window.toggleCommAccordion = function (commId, event) {
    if (event) event.stopPropagation();
    expandedComms[commId] = !expandedComms[commId];
    if (!expandedComms[commId] && addingChannelFor === commId) addingChannelFor = null;
    renderFriendsList();
  };

  window.selectCommChannel = function (commId, channelName) {
    activeChatId = commId;
    activeChannel = channelName || "general";
    expandedComms[commId] = true;
    openMenuMsgId = null;
    editingMsgId = null;
    cancelDmReply();
    cancelDmImage();
    renderFriendsList();
    renderChatMessages();
  };

  window.startAddChannel = function (commId) {
    addingChannelFor = addingChannelFor === commId ? null : commId;
    expandedComms[commId] = true;
    renderFriendsList();
    const inp = document.getElementById("inlineNewChanInput");
    if (inp) inp.focus();
  };

  window.submitNewChannel = async function (commId, e) {
    if (e) e.preventDefault();
    const inp = document.getElementById("inlineNewChanInput");
    if (!inp) return;
    const raw = inp.value.trim().toLowerCase().replace(/^#+/, "").replace(/\s+/g, "-").replace(/[^a-z0-9ăâîșț_-]/gi, "");
    if (!raw) { showAppToast("Scrie un nume valid de canal"); return; }

    const comm = communities.find(c => c.id === commId);
    if (!comm) return;
    if (!Array.isArray(comm.channels)) comm.channels = ["general"];
    if (comm.channels.includes(raw)) { showAppToast("Canalul există deja"); return; }

    comm.channels.push(raw);
    await window.sb.from("cc_communities").update({ channels: comm.channels }).eq("id", comm.id);
    addingChannelFor = null;
    selectCommChannel(commId, raw);
    showAppToast(`Canalul #${raw} a fost creat`);
  };

  window.deleteCommChannel = async function (commId, channelName, event) {
    if (event) event.stopPropagation();
    if (channelName === "general") return;
    const comm = communities.find(c => c.id === commId);
    if (!comm || !Array.isArray(comm.channels)) return;

    comm.channels = comm.channels.filter(ch => ch !== channelName);
    await window.sb.from("cc_communities").update({ channels: comm.channels }).eq("id", comm.id);
    await window.sb.from("cc_messages").delete().eq("thread_id", `${commId}::${channelName}`);
    delete threads[`${commId}::${channelName}`];

    if (activeChatId === commId && activeChannel === channelName) activeChannel = "general";
    renderFriendsList();
    renderChatMessages();
  };

  window.renderFriendsList = function () {
    const box = document.getElementById("friendsList");

    if (chatList.length === 0) {
      box.innerHTML = `<div class="empty-pane-state"><i data-lucide="messages-square"></i><p>Nu ai nicio conversație încă.</p><button type="button" class="cc-btn-outline" onclick="openUsersDirectory()">Începe o conversație</button></div>`;
      if (window.lucide) lucide.createIcons();
      return;
    }

    box.innerHTML = chatList.map(c => {
      const tKey = c.isCommunity ? `${c.id}::${activeChatId === c.id ? activeChannel : "general"}` : c.id;
      const msgs = threads[tKey] || [];
      const last = msgs[msgs.length - 1];
      const meLower = currentUser ? currentUser.username.toLowerCase() : "";
      const isLastMine = last && last.sender && last.sender.toLowerCase() === meLower;
      let preview = "Începe conversația";
      if (last) {
        const contentLabel = last.image && !last.text ? "A trimis o poză" : last.text;
        preview = isLastMine ? `Tu: ${contentLabel}` : `${c.isCommunity ? last.sender + ": " : ""}${contentLabel}`;
      }
      const time = last ? last.time : "";
      const isExpanded = !!expandedComms[c.id];

      const avInner = c.pfp
        ? `<img src="${c.pfp}" alt="${escapeHtml(c.name)}" class="cc-pfp-img" />`
        : escapeHtml(c.name.charAt(0).toUpperCase());

      let accordionHtml = "";
      if (c.isCommunity && isExpanded) {
        const commObj = communities.find(cm => cm.id === c.id);
        if (commObj) {
          const isOwner = currentUser && commObj.owner && commObj.owner.toLowerCase() === meLower;
          const channels = Array.isArray(commObj.channels) && commObj.channels.length > 0 ? commObj.channels : ["general"];
          const membersList = Array.isArray(commObj.membersList) ? commObj.membersList : [commObj.owner];

          const ownerHtml = isOwner ? `
            <button type="button" class="acc-item-btn" onclick="openCommunityModal('${commObj.id}')">
              <span class="acc-item-left"><i data-lucide="settings" style="width:14px; height:14px;"></i><span>Setări</span></span>
            </button>
            <div class="acc-sep"></div>
          ` : "";

          const channelsHtml = `
            <div class="acc-label">
              <span>Canale</span>
              ${isOwner ? `<button type="button" class="acc-plus-btn" onclick="startAddChannel('${commObj.id}')" title="Adaugă canal"><i data-lucide="plus" style="width:13px; height:13px;"></i></button>` : ""}
            </div>
            ${addingChannelFor === commObj.id ? `
              <form class="acc-inline-form" onsubmit="submitNewChannel('${commObj.id}', event)">
                <input type="text" id="inlineNewChanInput" placeholder="nume-canal..." />
                <button type="submit" class="cc-btn-outline" style="padding:4px 8px; font-size:0.74rem;">+</button>
              </form>
            ` : ""}
            ${channels.map(ch => {
              const isChActive = activeChatId === commObj.id && activeChannel === ch;
              return `
                <button type="button" class="acc-item-btn ${isChActive ? "active" : ""}" onclick="selectCommChannel('${commObj.id}', '${escapeHtml(ch)}')">
                  <span class="acc-item-left"><span class="acc-hash">#</span><span>${escapeHtml(ch)}</span></span>
                  ${isOwner && ch !== "general" ? `<span class="acc-del-chan" onclick="deleteCommChannel('${commObj.id}', '${escapeHtml(ch)}', event)"><i data-lucide="x" style="width:12px; height:12px;"></i></span>` : ""}
                </button>
              `;
            }).join("")}
            <div class="acc-sep"></div>
          `;

          const membersHtml = `
            <div class="acc-label"><span>Membri</span></div>
            ${membersList.map(mName => {
              const regM = allUsers.find(u => u.username.toLowerCase() === mName.toLowerCase());
              const mCol = regM ? regM.color : "#10B981";
              const mPfp = regM ? regM.pfp : null;
              const mMod = !!(regM && regM.is_moderator);
              const isThisOwner = commObj.owner && mName.toLowerCase() === commObj.owner.toLowerCase();
              const isSelf = mName.toLowerCase() === meLower;
              return `
                <button type="button" class="acc-member-row" onclick="${isSelf ? "" : `startDmFromDirectory('${escapeHtml(mName)}')`}">
                  <span class="acc-member-av" data-ui-tip="${escapeHtml(mName)}" style="background:${mCol}; color:${isColorBright(mCol) ? "#111214" : "#fff"};">
                    ${renderUserAvatarHtml(mName, mCol, mPfp)}
                  </span>
                  <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(mName)}</span>
                  ${modBadgeHtml(mMod)}
                  ${isThisOwner ? `<span class="acc-owner-tag"><span class="comm-crown" data-ui-tip="Proprietar"><i data-lucide="crown"></i></span></span>` : ""}
                </button>
              `;
            }).join("")}
          `;

          accordionHtml = `<div class="comm-accordion">${ownerHtml}${channelsHtml}${membersHtml}</div>`;
        }
      }

      return `
        <div class="friend-item-wrap">
          <div class="friend-item ${c.id === activeChatId ? "active" : ""}" onclick="selectFriend('${c.id}')">
            <div class="friend-av ${c.isCommunity ? "is-comm" : ""}" data-ui-tip="${escapeHtml(c.name)}" style="background:${c.color || "#262A33"}; color:${isColorBright(c.color) ? "#111214" : "#fff"};">
              ${avInner}
            </div>
            <div class="friend-meta">
              <div class="friend-top-row">
                <strong style="display:flex; align-items:center; gap:4px;">${escapeHtml(c.name)} ${!c.isCommunity ? modBadgeHtml(c.isMod) : ""}</strong>
                <span class="friend-time">${escapeHtml(time)}</span>
              </div>
              <div class="friend-last-row">
                <span class="friend-last-msg">${escapeHtml(preview)}</span>
              </div>
            </div>
            ${c.isCommunity ? `
              <button type="button" class="comm-chevron-btn ${isExpanded ? "open" : ""}" onclick="toggleCommAccordion('${c.id}', event)">
                <i data-lucide="chevron-down" style="width:15px; height:15px;"></i>
              </button>
            ` : ""}
          </div>
          ${accordionHtml}
        </div>
      `;
    }).join("");

    if (window.lucide) lucide.createIcons();
  };

  window.selectFriend = function (id) {
    const chat = chatList.find(c => c.id === id);
    if (chat && chat.isCommunity) {
      if (activeChatId !== id) activeChannel = "general";
      expandedComms[id] = true;
    }
    activeChatId = id;
    openMenuMsgId = null;
    editingMsgId = null;
    cancelDmReply();
    cancelDmImage();
    renderFriendsList();
    renderChatMessages();
  };

  function getSenderMeta(senderName, fallbackColor) {
    const reg = allUsers.find(u => u.username.toLowerCase() === senderName.toLowerCase());
    return {
      color: reg ? reg.color : (fallbackColor || "#10B981"),
      pfp: reg ? reg.pfp : null,
      isMod: !!(reg && reg.is_moderator)
    };
  }

  function renderChatMessages() {
    const chat = chatList.find(c => c.id === activeChatId);
    const head = document.getElementById("chatPaneHead");
    const msgBox = document.getElementById("chatPaneMessages");
    const compose = document.querySelector(".chat-compose");

    if (!chat) {
      head.innerHTML = `<div class="chat-pane-user"><div><strong>Conversații</strong><span>Nicio conversație selectată</span></div></div>`;
      msgBox.innerHTML = `<div class="empty-pane-state"><i data-lucide="message-square"></i><p>Selectează o conversație din stânga sau caută un utilizator pentru a începe una nouă.</p><button type="button" class="cc-btn-outline" onclick="openUsersDirectory()">Caută utilizatori</button></div>`;
      if (compose) compose.style.display = "none";
      if (window.lucide) lucide.createIcons();
      return;
    }

    if (compose) compose.style.display = "block";
    const headAvInner = chat.pfp
      ? `<img src="${chat.pfp}" alt="${escapeHtml(chat.name)}" class="cc-pfp-img" />`
      : escapeHtml(chat.name.charAt(0).toUpperCase());

    const subLabel = chat.isCommunity ? `#${activeChannel} • ${chat.sub}` : (chat.sub || "Conversație directă");

    head.innerHTML = `
      <div class="chat-pane-user">
        <div class="friend-av ${chat.isCommunity ? "is-comm" : ""}" style="${chat.isCommunity ? "background: var(--accent); color: var(--on-accent, #111214);" : `background:${chat.color}; color:${isColorBright(chat.color) ? "#111214" : "#fff"};`}">
          ${headAvInner}
        </div>
        <div>
          <strong style="display:flex; align-items:center; gap:5px;">${escapeHtml(chat.name)} ${!chat.isCommunity ? modBadgeHtml(chat.isMod) : ""}</strong>
          <span>${escapeHtml(subLabel)}</span>
        </div>
      </div>
    `;

    document.getElementById("dmInput").placeholder = chat.isCommunity
      ? `Scrie un mesaj în #${activeChannel}...`
      : `Scrie un mesaj pentru ${chat.name}...`;

    const tKey = getThreadKey(chat.id, activeChannel);
    const msgs = threads[tKey] || [];
    const meLower = currentUser ? currentUser.username.toLowerCase() : "";

    const introHtml = `
      <div class="chat-start-note">
        <strong style="display:flex; align-items:center; gap:5px;">${chat.isCommunity ? `#${escapeHtml(activeChannel)}` : `${escapeHtml(chat.name)} ${modBadgeHtml(chat.isMod)}`}</strong>
        ${chat.isCommunity ? `${escapeHtml(chat.name)} • Începutul canalului` : `${escapeHtml(chat.sub || "")}${chat.sub ? " • " : ""}Începutul conversației`}
      </div>
    `;

    const messagesHtml = msgs.map((m, idx) => {
      const senderName = m.sender || chat.name;
      const isMe = senderName.toLowerCase() === meLower;

      const prev = msgs[idx - 1];
      const next = msgs[idx + 1];
      const prevSender = prev ? prev.sender : null;
      const nextSender = next ? next.sender : null;

      const isGrouped = prev && prevSender && prevSender.toLowerCase() === senderName.toLowerCase() && !m.replyTo;
      const isLastInBurst = !next || !nextSender || nextSender.toLowerCase() !== senderName.toLowerCase() || !!next.replyTo;

      const meta = getSenderMeta(senderName, m.senderColor || chat.color);

      let avatarHtml = "";
      if (!isMe) {
        if (isLastInBurst) {
          avatarHtml = `
            <div class="dm-in-avatar" data-ui-tip="${escapeHtml(senderName)}" style="background:${meta.color}; color:${isColorBright(meta.color) ? "#111214" : "#fff"};">
              ${renderUserAvatarHtml(senderName, meta.color, meta.pfp)}
            </div>
          `;
        } else {
          avatarHtml = `<div class="dm-in-spacer"></div>`;
        }
      }

      const isEditing = editingMsgId === m.id;
      const isMenuOpen = openMenuMsgId === m.id;

      const menuHtml = isMenuOpen ? `
        <div class="dm-menu" onclick="event.stopPropagation()">
          <button type="button" class="dm-menu-item" onclick="startDmReply(${m.id})">
            <i data-lucide="reply" style="width:13px; height:13px;"></i> Răspunde
          </button>
          ${isMe ? `
            <button type="button" class="dm-menu-item" onclick="startEditMessage(${m.id})">
              <i data-lucide="pencil" style="width:13px; height:13px;"></i> Editează
            </button>
            <button type="button" class="dm-menu-item danger" onclick="deleteOwnMessage(${m.id})">
              <i data-lucide="trash-2" style="width:13px; height:13px;"></i> Șterge
            </button>
          ` : `
            <button type="button" class="dm-menu-item danger" onclick="openReportModal(${m.id})">
              <i data-lucide="flag" style="width:13px; height:13px;"></i> Raportează
            </button>
          `}
        </div>
      ` : "";

      const bodyContent = isEditing ? `
        <form class="dm-inline-edit" onsubmit="saveEditedMessage(${m.id}, event)">
          <input type="text" id="editMsgInput" value="${escapeHtml(m.text)}" required />
          <div class="dm-inline-edit-btns">
            <button type="button" class="cc-btn-outline" style="padding:4px 9px; font-size:0.75rem;" onclick="cancelEditMessage()">Anulează</button>
            <button type="submit" class="submit-btn" style="width:auto; padding:4px 10px; font-size:0.75rem;">Salvează</button>
          </div>
        </form>
      ` : `
        ${m.image ? `<img src="${m.image}" alt="Poză" class="dm-msg-img" />` : ""}
        ${m.text ? `<div>${escapeHtml(m.text)}</div>` : ""}
      `;

      return `
        <div class="dm-row ${isMe ? "out" : ""} ${isGrouped ? "grouped" : ""}">
          ${avatarHtml}
          <div class="dm-bubble-wrap">
            <div class="dm-bubble">
              ${!isMe && chat.isCommunity && !isGrouped ? `<div class="dm-sender-name" style="display:flex; align-items:center; gap:4px;">${escapeHtml(senderName)} ${modBadgeHtml(meta.isMod)}</div>` : ""}
              ${m.replyTo ? `<div class="dm-quote"><strong>${escapeHtml(m.replyTo.who)}:</strong> ${escapeHtml(m.replyTo.text)}</div>` : ""}
              ${bodyContent}
              <div class="dm-foot">
                ${m.edited ? `<span class="dm-edited-tag">editat</span>` : ""}
                <span>${escapeHtml(m.time)}</span>
                ${isMe ? `<i data-lucide="check-check"></i>` : ""}
              </div>
            </div>
            <button type="button" class="dm-more-btn ${isMenuOpen ? "open" : ""}" onclick="toggleMsgMenu(${m.id}, event)">
              <i data-lucide="more-horizontal" style="width:14px; height:14px;"></i>
            </button>
            ${menuHtml}
          </div>
        </div>
      `;
    }).join("");

    msgBox.innerHTML = introHtml + messagesHtml;
    if (!editingMsgId && !openMenuMsgId) msgBox.scrollTop = msgBox.scrollHeight;
    if (window.lucide) lucide.createIcons();
  }

  document.addEventListener("click", () => {
    if (openMenuMsgId !== null) {
      openMenuMsgId = null;
      renderChatMessages();
    }
  });

  window.toggleMsgMenu = function (msgId, event) {
    if (event) event.stopPropagation();
    openMenuMsgId = openMenuMsgId === msgId ? null : msgId;
    renderChatMessages();
  };

  window.startEditMessage = function (msgId) {
    openMenuMsgId = null;
    editingMsgId = msgId;
    renderChatMessages();
    const inp = document.getElementById("editMsgInput");
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  };

  window.cancelEditMessage = function () { editingMsgId = null; renderChatMessages(); };

  window.saveEditedMessage = async function (msgId, e) {
    e.preventDefault();
    const inp = document.getElementById("editMsgInput");
    if (!inp) return;
    const newText = inp.value.trim();
    if (!newText) return;

    const tKey = getThreadKey(activeChatId, activeChannel);
    const msgs = threads[tKey] || [];
    const msg = msgs.find(m => m.id === msgId);
    if (msg) {
      msg.text = newText;
      msg.edited = true;
      await window.sb.from("cc_messages").update({ text: newText, edited: true }).eq("id", msgId);
    }
    editingMsgId = null;
    renderFriendsList();
    renderChatMessages();
  };

  window.deleteOwnMessage = async function (msgId) {
    openMenuMsgId = null;
    const tKey = getThreadKey(activeChatId, activeChannel);
    threads[tKey] = (threads[tKey] || []).filter(m => m.id !== msgId);
    await window.sb.from("cc_messages").delete().eq("id", msgId);
    renderFriendsList();
    renderChatMessages();
    showAppToast("Mesaj șters");
  };

  /* === RAPORTARE === */
  window.openReportModal = function (msgId) {
    openMenuMsgId = null;
    const chat = chatList.find(c => c.id === activeChatId);
    const tKey = getThreadKey(activeChatId, activeChannel);
    const msgs = threads[tKey] || [];
    const targetMsg = msgs.find(m => m.id === msgId);
    if (!targetMsg || !chat) return;

    const targetAuthor = targetMsg.sender || chat.name;
    reportContext = {
      reportedUser: targetAuthor,
      chatTitle: chat.isCommunity ? `${chat.name} (#${activeChannel})` : `Conversație cu ${chat.name}`,
      tKey
    };

    const candidateMsgs = msgs.filter(m => (m.sender || chat.name).toLowerCase() === targetAuthor.toLowerCase()).slice(-15);
    document.getElementById("reportMsgPicker").innerHTML = candidateMsgs.map(m => `
      <label class="report-pick-item">
        <input type="checkbox" class="report-msg-cb" value="${m.id}" ${m.id === msgId ? "checked" : ""} />
        <div>
          <strong style="font-size:0.78rem;">${escapeHtml(m.sender || targetAuthor)}</strong>
          <span style="font-size:0.7rem; color:var(--muted);"> • ${escapeHtml(m.time)}</span>
          <div style="color:var(--text); margin-top:2px;">${m.image && !m.text ? "[Poză]" : escapeHtml(m.text)}</div>
        </div>
      </label>
    `).join("");

    document.getElementById("reportReasonSelect").value = "";
    document.getElementById("reportDescInput").value = "";
    document.getElementById("reportModal").classList.add("open");
    renderChatMessages();
  };

  window.closeReportModal = function () { reportContext = null; document.getElementById("reportModal").classList.remove("open"); };

  window.submitUserReport = async function (e) {
    e.preventDefault();
    if (!reportContext || !currentUser) return;

    const checkedIds = [...document.querySelectorAll(".report-msg-cb:checked")].map(cb => Number(cb.value));
    const reason = document.getElementById("reportReasonSelect").value;
    const desc = document.getElementById("reportDescInput").value.trim();

    if (checkedIds.length === 0) { showAppToast("Selectează cel puțin un mesaj"); return; }
    if (!reason) { showAppToast("Alege motivul raportării"); return; }

    const msgs = threads[reportContext.tKey] || [];
    const pickedMessages = msgs.filter(m => checkedIds.includes(m.id)).map(m => ({
      sender: m.sender || reportContext.reportedUser,
      text: m.text || "",
      image: m.image || null,
      time: m.time
    }));

    const { error } = await window.sb.from("cc_reports").insert({
      reporter: currentUser.username,
      reported_user: reportContext.reportedUser,
      chat_title: reportContext.chatTitle,
      reason,
      description: desc,
      messages: pickedMessages,
      created_label: new Date().toLocaleString("ro-RO", { dateStyle: "short", timeStyle: "short" })
    });

    if (error) { showAppToast("Eroare la trimitere"); return; }
    closeReportModal();
    showAppToast("Raportarea a fost trimisă");
  };

  /* === MODERARE === */
  window.toggleCustomDuration = function () {
    const val = document.getElementById("banDurationPreset").value;
    document.getElementById("customDurRow").classList.toggle("show", val === "custom");
  };

  async function renderModerationPage() {
    if (!currentUser || !currentUser.isModerator) return;
    const users = allUsers.filter(u => u.username.toLowerCase() !== currentUser.username.toLowerCase());
    const optionsHtml = users.length > 0
      ? users.map(u => `<option value="${escapeHtml(u.username)}">${escapeHtml(u.username)}</option>`).join("")
      : `<option value="">Niciun alt utilizator</option>`;

    document.getElementById("banTargetSelect").innerHTML = optionsHtml;
    document.getElementById("warnTargetSelect").innerHTML = optionsHtml;

    const { data } = await window.sb.from("cc_bans").select("*");
    const now = Date.now();
    bansCache = (data || []).filter(b => !b.expires_at || Number(b.expires_at) > now);

    const listEl = document.getElementById("activeBansList");
    if (bansCache.length === 0) {
      listEl.innerHTML = `<p style="font-size:0.84rem; color:var(--muted);">Niciun utilizator interzis momentan.</p>`;
    } else {
      listEl.innerHTML = bansCache.map(b => `
        <div class="mini-item">
          <div>
            <strong>${escapeHtml(b.username)}</strong>
            <span style="color:var(--danger); font-size:0.78rem;"> • ${escapeHtml(b.duration)}</span>
            <div style="font-size:0.78rem; color:var(--muted); margin-top:2px;">Motiv: ${escapeHtml(b.reason)}</div>
          </div>
          <button type="button" class="cc-btn-outline" onclick="unbanUser('${escapeHtml(b.username)}')">Ridică ban</button>
        </div>
      `).join("");
    }
  }

  window.applyBanAction = async function (e) {
    e.preventDefault();
    const target = document.getElementById("banTargetSelect").value;
    const preset = document.getElementById("banDurationPreset").value;
    const reason = document.getElementById("banReasonInput").value.trim();
    if (!target || !reason) return;

    let durationLabel = "Permanent";
    let expiresAt = null;
    const now = Date.now();

    if (preset === "1h") { durationLabel = "1 oră"; expiresAt = now + 3600000; }
    else if (preset === "24h") { durationLabel = "24 ore"; expiresAt = now + 86400000; }
    else if (preset === "7d") { durationLabel = "7 zile"; expiresAt = now + 7 * 86400000; }
    else if (preset === "30d") { durationLabel = "30 zile"; expiresAt = now + 30 * 86400000; }
    else if (preset === "custom") {
      const num = Math.max(1, parseInt(document.getElementById("banCustomVal").value, 10) || 10);
      const unit = document.getElementById("banCustomUnit").value;
      const mult = unit === "m" ? 60000 : unit === "h" ? 3600000 : 86400000;
      const unitLabel = unit === "m" ? "minute" : unit === "h" ? "ore" : "zile";
      durationLabel = `${num} ${unitLabel}`;
      expiresAt = now + num * mult;
    }

    await window.sb.from("cc_bans").upsert({
      username: target,
      duration: durationLabel,
      expires_at: expiresAt,
      reason,
      issued_by: currentUser.username
    }, { onConflict: "username" });

    document.getElementById("banReasonInput").value = "";
    renderModerationPage();
    showAppToast(`${target} a fost interzis (${durationLabel})`);
  };

  window.unbanUser = async function (username) {
    await window.sb.from("cc_bans").delete().eq("username", username);
    renderModerationPage();
    showAppToast(`Ban-ul pentru ${username} a fost ridicat`);
  };

  window.applyWarnAction = async function (e) {
    e.preventDefault();
    const target = document.getElementById("warnTargetSelect").value;
    const reason = document.getElementById("warnReasonInput").value.trim();
    if (!target || !reason) return;

    await window.sb.from("cc_warnings").insert({
      username: target,
      reason,
      issued_by: currentUser.username,
      seen: false
    });
    document.getElementById("warnReasonInput").value = "";
    showAppToast(`Avertisment trimis către ${target}`);
  };

  /* === RAPORTARI === */
  async function renderReportsPage() {
    if (!currentUser || !currentUser.isModerator) return;
    const { data } = await window.sb.from("cc_reports").select("*").order("id", { ascending: false });
    reportsCache = data || [];
    syncModeratorUI();

    const listEl = document.getElementById("reportsList");
    if (reportsCache.length === 0) {
      listEl.innerHTML = `<div class="empty-pane-state" style="min-height: 220px;"><i data-lucide="flag"></i><p>Nicio raportare activă momentan.</p></div>`;
      if (window.lucide) lucide.createIcons();
      return;
    }

    listEl.innerHTML = reportsCache.map(r => `
      <div class="report-card">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
          <div>
            <strong style="font-size:0.96rem;">Raportat: ${escapeHtml(r.reported_user)}</strong>
            <div style="font-size:0.78rem; color:var(--muted); margin-top:2px;">
              De către <strong>${escapeHtml(r.reporter)}</strong> • ${escapeHtml(r.chat_title)} • ${escapeHtml(r.created_label)}
            </div>
          </div>
          <span class="comm-joined-tag" style="position:static; background:rgba(224,82,82,0.14); color:var(--danger);">${escapeHtml(r.reason)}</span>
        </div>

        ${r.description ? `<div style="font-size:0.86rem; color:var(--text);"><strong>Descriere:</strong> ${escapeHtml(r.description)}</div>` : ""}

        <div class="report-evidence-list">
          <span class="micro-label" style="margin-bottom:2px;">Mesaje raportate (${(r.messages || []).length})</span>
          ${(r.messages || []).map(m => `
            <div>
              <strong>${escapeHtml(m.sender)}</strong> <span style="font-size:0.72rem; color:var(--muted);">${escapeHtml(m.time)}</span>
              ${m.image ? `<img src="${m.image}" class="dm-msg-img" style="max-width:180px; margin-top:4px;" />` : ""}
              ${m.text ? `<div>${escapeHtml(m.text)}</div>` : ""}
            </div>
          `).join("")}
        </div>

        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="cc-btn-outline" onclick="modQuickWarn('${escapeHtml(r.reported_user)}')">Avertizează</button>
          <button type="button" class="cc-btn-danger" onclick="modQuickBan('${escapeHtml(r.reported_user)}')">Interzice</button>
          <button type="button" class="cc-btn-outline" style="margin-left:auto;" onclick="resolveReport(${r.id})">Închide raportul</button>
        </div>
      </div>
    `).join("");

    if (window.lucide) lucide.createIcons();
  }

  window.modQuickWarn = function (username) {
    switchAppPage("mod");
    const sel = document.getElementById("warnTargetSelect");
    if (sel) sel.value = username;
    document.getElementById("warnReasonInput").focus();
  };

  window.modQuickBan = function (username) {
    switchAppPage("mod");
    const sel = document.getElementById("banTargetSelect");
    if (sel) sel.value = username;
    document.getElementById("banReasonInput").focus();
  };

  window.resolveReport = async function (id) {
    await window.sb.from("cc_reports").delete().eq("id", id);
    reportsCache = reportsCache.filter(r => r.id !== id);
    syncModeratorUI();
    renderReportsPage();
    showAppToast("Raportare închisă");
  };

  /* === TRIMITERE POZE & MESAJE === */
  window.handleDmFilePick = function (e) {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    if (file.type && file.type.startsWith("video/")) { showAppToast("Videoclipurile nu sunt suportate momentan"); return; }
    compressImage(file, 720, false, (dataUrl) => {
      pendingDmImage = dataUrl;
      document.getElementById("dmImgPreviewEl").src = dataUrl;
      document.getElementById("dmImgPreview").classList.add("show");
      document.getElementById("dmInput").focus();
    });
  };

  window.cancelDmImage = function () {
    pendingDmImage = null;
    const prev = document.getElementById("dmImgPreview");
    if (prev) prev.classList.remove("show");
  };

  window.startDmReply = function (msgId) {
    openMenuMsgId = null;
    const tKey = getThreadKey(activeChatId, activeChannel);
    const msgs = threads[tKey] || [];
    const msg = msgs.find(m => m.id === msgId);
    if (!msg) return;
    const who = msg.sender || "Utilizator";
    const baseText = msg.text || (msg.image ? "Poză" : "");
    const snippet = baseText.length > 60 ? baseText.slice(0, 60) + "..." : baseText;
    dmReply = { who, text: snippet };
    document.getElementById("dmReplyText").textContent = `Răspunzi lui ${who}: ${snippet}`;
    document.getElementById("dmReplyPreview").classList.add("show");
    renderChatMessages();
    document.getElementById("dmInput").focus();
  };

  window.cancelDmReply = function () { dmReply = null; document.getElementById("dmReplyPreview").classList.remove("show"); };

  window.sendDmMessage = async function (e) {
    e.preventDefault();
    const input = document.getElementById("dmInput");
    const text = input.value.trim();
    if ((!text && !pendingDmImage) || !activeChatId || !currentUser) return;

    const tKey = getThreadKey(activeChatId, activeChannel);
    const now = new Date().toLocaleTimeString("ro-RO", { hour: "2-digit", minute: "2-digit" });

    const payload = {
      thread_id: tKey,
      sender: currentUser.username,
      sender_color: currentUser.color || "#E5B82E",
      text,
      image: pendingDmImage || null,
      reply_to: dmReply ? { ...dmReply } : null,
      edited: false,
      time_label: now
    };

    input.value = "";
    cancelDmReply();
    cancelDmImage();
    playClickSound();

    const { data, error } = await window.sb.from("cc_messages").insert(payload).select().single();
    if (error) { showAppToast("Eroare la trimitere"); return; }

    if (!threads[tKey]) threads[tKey] = [];
    if (!threads[tKey].some(m => m.id === data.id)) {
      threads[tKey].push(mapMsgRow(data));
    }
    renderFriendsList();
    renderChatMessages();
  };

  /* === COMUNITATI === */
  window.renderCommunities = function () {
    const q = (document.getElementById("commSearch").value || "").toLowerCase().trim();
    const grid = document.getElementById("communitiesGrid");

    if (communities.length === 0) {
      grid.innerHTML = `<div class="empty-pane-state" style="grid-column: 1 / -1; min-height: 260px;"><i data-lucide="users"></i><p>Nu există comunități create momentan.</p><button type="button" class="submit-btn" style="width:auto; padding: 9px 16px;" onclick="openCreateCommModal()">Creează prima comunitate</button></div>`;
      if (window.lucide) lucide.createIcons();
      return;
    }

    const filtered = communities.filter(c => c.name.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q));
    if (filtered.length === 0) {
      grid.innerHTML = `<div class="empty-pane-state" style="grid-column: 1 / -1;"><p>Nicio comunitate găsită.</p></div>`;
      return;
    }

    grid.innerHTML = filtered.map(c => {
      const amMember = currentUser ? isUserMemberOfComm(c, currentUser.username) : false;
      const isSelected = selectedCommId === c.id;
      const thumbInner = c.pfp ? `<img src="${c.pfp}" alt="${escapeHtml(c.name)}" class="cc-pfp-img" />` : escapeHtml(c.name.charAt(0).toUpperCase());
      return `
        <article class="comm-card ${isSelected ? "is-selected" : ""}" onclick="openCommunityModal('${c.id}')">
          <div class="comm-thumb">
            <span class="comm-cat-tag">${escapeHtml(c.category)}</span>
            ${amMember ? `<span class="comm-joined-tag">Membru</span>` : ""}
            <div class="comm-thumb-icon">${thumbInner}</div>
          </div>
          <div class="comm-card-body">
            <div><h3>${escapeHtml(c.name)}</h3><p>${escapeHtml(c.desc)}</p></div>
            <div class="comm-card-meta">
              <span><i data-lucide="calendar"></i> ${escapeHtml(c.createdAt)}</span>
              <span><i data-lucide="users"></i> ${c.members} ${c.members === 1 ? "membru" : "membri"}</span>
            </div>
          </div>
        </article>
      `;
    }).join("");

    if (window.lucide) lucide.createIcons();
  };

  window.openCommunityModal = function (id) {
    const comm = communities.find(c => c.id === id);
    if (!comm) return;

    selectedCommId = id;
    renderCommunities();

    const isOwner = currentUser && comm.owner && comm.owner.toLowerCase() === currentUser.username.toLowerCase();
    const amMember = currentUser ? isUserMemberOfComm(comm, currentUser.username) : false;
    const membersList = Array.isArray(comm.membersList) ? comm.membersList : [comm.owner];
    const availToAdd = allUsers.filter(u => !membersList.some(m => m.toLowerCase() === u.username.toLowerCase()));
    const avInner = comm.pfp ? `<img src="${comm.pfp}" alt="${escapeHtml(comm.name)}" class="cc-pfp-img" />` : escapeHtml(comm.name.charAt(0).toUpperCase());

    const membersHtml = membersList.map(m => {
      const isThisOwner = comm.owner && m.toLowerCase() === comm.owner.toLowerCase();
      return `
        <div class="comm-member-row">
          <span style="display:flex; align-items:center; gap:6px;">
            <strong>${escapeHtml(m)}</strong>
            ${modBadgeHtml(isUserMod(m))}
            ${isThisOwner ? `<span class="comm-crown" data-ui-tip="Proprietar"><i data-lucide="crown"></i></span>` : ""}
          </span>
          ${isOwner && !isThisOwner ? `<button type="button" class="cc-btn-danger" style="padding:4px 9px; font-size:0.74rem;" onclick="excludeCommMember('${comm.id}', '${escapeHtml(m)}')">Exclude</button>` : ""}
        </div>
      `;
    }).join("");

    const ownerControlsHtml = isOwner ? `
      <div class="comm-owner-panel">
        <h3 style="font-size:1rem; color:var(--accent);">Administrare comunitate</h3>
        <div class="comm-owner-grid">
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <label class="cc-btn-outline" style="display:inline-flex; align-items:center; gap:6px; cursor:pointer;">
              <i data-lucide="image-plus" style="width:14px; height:14px;"></i>
              Schimbă poza comunității
              <input type="file" accept="image/*,video/*" style="display:none;" onchange="uploadCommPfp('${comm.id}', event)" />
            </label>
            ${comm.pfp ? `<button type="button" class="cc-btn-outline" onclick="removeCommPfp('${comm.id}')">Revino la inițială</button>` : ""}
          </div>
          <div class="input-group" style="margin-bottom:0;"><label for="editCommName">Nume comunitate</label><input class="cc-plain-input" type="text" id="editCommName" value="${escapeHtml(comm.name)}" /></div>
          <div class="input-group" style="margin-bottom:0;"><label for="editCommDesc">Descriere</label><textarea class="cc-plain-input" id="editCommDesc" rows="2" style="resize:vertical;">${escapeHtml(comm.fullDesc || comm.desc)}</textarea></div>
          <div style="display:flex; gap:8px; justify-content:space-between; flex-wrap:wrap;">
            <button type="button" class="submit-btn" style="width:auto; padding:8px 14px; font-size:0.82rem;" onclick="saveCommEdits('${comm.id}')">Salvează modificările</button>
            <button type="button" class="cc-btn-danger" onclick="deleteCommunity('${comm.id}')">Șterge comunitatea</button>
          </div>
          <div style="margin-top:6px;">
            <label style="display:block; font-size:0.8rem; color:var(--muted); margin-bottom:6px;">Adaugă membru</label>
            <div class="comm-inline-add">
              ${availToAdd.length > 0 ? `<select class="select-input" id="addCommMemberSelect" style="flex:1;">${availToAdd.map(u => `<option value="${escapeHtml(u.username)}">${escapeHtml(u.username)}</option>`).join("")}</select><button type="button" class="cc-btn-outline" onclick="addCommMemberFromSelect('${comm.id}')">Adaugă</button>` : `<input class="cc-plain-input" type="text" id="addCommMemberInput" placeholder="Username membru..." /><button type="button" class="cc-btn-outline" onclick="addCommMemberFromInput('${comm.id}')">Adaugă</button>`}
            </div>
          </div>
        </div>
      </div>
    ` : "";

    document.getElementById("communityModalContent").innerHTML = `
      <div class="comm-modal-hero"><div style="display:flex; align-items:center; gap:16px;"><div class="comm-modal-avatar">${avInner}</div><div><span class="comm-cat-tag" style="position:static; display:inline-block; margin-bottom:6px;">${escapeHtml(comm.category)}</span><h2 style="font-size: clamp(1.4rem, 3vw, 1.9rem);">${escapeHtml(comm.name)}</h2></div></div></div>
      <div class="comm-modal-body">
        <div>
          <h3 style="margin-bottom:8px; font-size:1rem;">Despre comunitate</h3>
          <p style="color:var(--muted); line-height:1.6; margin-bottom:18px; font-size:0.9rem;">${escapeHtml(comm.fullDesc || comm.desc)}</p>
          <h3 style="margin-bottom:6px; font-size:1rem;">Membri (${comm.members})</h3>
          <div class="comm-members-list">${membersHtml}</div>
          ${ownerControlsHtml}
        </div>
        <div class="comm-stat-box">
          <div class="comm-stat-row"><span>Creată la</span><strong>${escapeHtml(comm.createdAt)}</strong></div>
          <div class="comm-stat-row"><span>Membri</span><strong>${comm.members}</strong></div>
          <div class="comm-stat-row" style="border-bottom:none; padding-bottom:0;"><span>Proprietar</span><strong>${escapeHtml(comm.owner)}</strong></div>
          <button type="button" class="submit-btn" onclick="joinOrOpenCommunity('${comm.id}')" style="margin-top:6px;"><i data-lucide="${amMember ? "messages-square" : "arrow-right"}"></i><span>${amMember ? "Deschide chat-ul comunității" : "Intră în comunitate"}</span></button>
        </div>
      </div>
    `;

    document.getElementById("communityModal").classList.add("open");
    if (window.lucide) lucide.createIcons();
  };

  window.closeCommunityModal = function () { document.getElementById("communityModal").classList.remove("open"); selectedCommId = null; renderCommunities(); };

  window.uploadCommPfp = function (commId, e) {
    const file = e.target.files[0]; e.target.value = "";
    compressImage(file, 180, true, async (dataUrl) => {
      const comm = communities.find(c => c.id === commId);
      if (!comm) return;
      comm.pfp = dataUrl;
      await window.sb.from("cc_communities").update({ pfp: dataUrl }).eq("id", commId);
      rebuildChatList(); renderFriendsList(); openCommunityModal(commId);
      showAppToast("Poza comunității a fost actualizată");
    });
  };

  window.removeCommPfp = async function (commId) {
    const comm = communities.find(c => c.id === commId);
    if (!comm) return;
    comm.pfp = null;
    await window.sb.from("cc_communities").update({ pfp: null }).eq("id", commId);
    rebuildChatList(); renderFriendsList(); openCommunityModal(commId);
  };

  window.saveCommEdits = async function (commId) {
    const comm = communities.find(c => c.id === commId);
    if (!comm) return;
    const newName = document.getElementById("editCommName").value.trim();
    const newDesc = document.getElementById("editCommDesc").value.trim();
    if (!newName || !newDesc) { showAppToast("Completează numele și descrierea"); return; }
    comm.name = newName; comm.desc = newDesc; comm.fullDesc = newDesc;
    await window.sb.from("cc_communities").update({ name: newName, description: newDesc }).eq("id", commId);
    rebuildChatList(); renderFriendsList(); renderChatMessages(); openCommunityModal(commId);
    showAppToast("Comunitate actualizată");
  };

  window.addCommMemberFromSelect = function (commId) { const s = document.getElementById("addCommMemberSelect"); if (s && s.value) addMemberToComm(commId, s.value); };
  window.addCommMemberFromInput = function (commId) { const i = document.getElementById("addCommMemberInput"); if (i && i.value.trim()) addMemberToComm(commId, i.value.trim()); };

  async function addMemberToComm(commId, username) {
    const comm = communities.find(c => c.id === commId);
    if (!comm) return;
    if (!Array.isArray(comm.membersList)) comm.membersList = [comm.owner];
    if (comm.membersList.some(m => m.toLowerCase() === username.toLowerCase())) { showAppToast("Utilizatorul este deja membru"); return; }
    comm.membersList.push(username); comm.members = comm.membersList.length;
    await window.sb.from("cc_communities").update({ members_list: comm.membersList }).eq("id", commId);
    rebuildChatList(); renderFriendsList(); openCommunityModal(commId);
    showAppToast(`${username} a fost adăugat`);
  }

  window.excludeCommMember = async function (commId, username) {
    const comm = communities.find(c => c.id === commId);
    if (!comm || !Array.isArray(comm.membersList)) return;
    comm.membersList = comm.membersList.filter(m => m.toLowerCase() !== username.toLowerCase());
    comm.members = comm.membersList.length;
    await window.sb.from("cc_communities").update({ members_list: comm.membersList }).eq("id", commId);
    rebuildChatList(); renderFriendsList(); openCommunityModal(commId);
    showAppToast(`${username} a fost exclus`);
  };

  window.deleteCommunity = async function (commId) {
    await window.sb.from("cc_communities").delete().eq("id", commId);
    await window.sb.from("cc_messages").delete().like("thread_id", `${commId}::%`);
    communities = communities.filter(c => c.id !== commId);
    Object.keys(threads).forEach(k => { if (k === commId || k.startsWith(commId + "::")) delete threads[k]; });
    if (activeChatId === commId) activeChatId = null;
    rebuildChatList(); closeCommunityModal(); renderFriendsList(); renderChatMessages();
    showAppToast("Comunitatea a fost ștearsă");
  };

  window.joinOrOpenCommunity = async function (id) {
    const comm = communities.find(c => c.id === id);
    if (!comm || !currentUser) return;
    if (!Array.isArray(comm.membersList)) comm.membersList = [comm.owner];
    if (!isUserMemberOfComm(comm, currentUser.username)) {
      comm.membersList.push(currentUser.username);
      comm.members = comm.membersList.length;
      await window.sb.from("cc_communities").update({ members_list: comm.membersList }).eq("id", id);
    }
    rebuildChatList(); closeCommunityModal(); switchAppPage("chat"); selectCommChannel(comm.id, "general");
  };

  window.openCreateCommModal = function () {
    document.getElementById("newCommName").value = ""; document.getElementById("newCommCat").value = ""; document.getElementById("newCommDesc").value = "";
    document.getElementById("createCommModal").classList.add("open");
  };
  window.closeCreateCommModal = function () { document.getElementById("createCommModal").classList.remove("open"); };

  window.createCommunity = async function (e) {
    e.preventDefault();
    const name = document.getElementById("newCommName").value.trim();
    const category = document.getElementById("newCommCat").value.trim() || "General";
    const desc = document.getElementById("newCommDesc").value.trim();
    if (!name || !desc || !currentUser) return;
    const today = new Date().toLocaleDateString("ro-RO", { day: "2-digit", month: "short", year: "numeric" });
    const row = {
      id: "comm-" + Date.now(),
      name,
      category,
      pfp: null,
      description: desc,
      created_label: today,
      channels: ["general"],
      members_list: [currentUser.username],
      owner: currentUser.username
    };
    const { error } = await window.sb.from("cc_communities").insert(row);
    if (error) { showAppToast("Eroare la crearea comunității"); return; }
    communities.unshift(mapCommRow(row));
    rebuildChatList(); closeCreateCommModal(); renderCommunities(); renderFriendsList();
    showAppToast(`Comunitatea „${name}” a fost creată`);
  };

  /* === SETARI === */
  function renderSettingsPage() {
    if (!currentUser) return;
    document.getElementById("setUsername").value = currentUser.username;
    document.getElementById("setStatus").value = currentUser.status || "Online";

    const pfpPrev = document.getElementById("setPfpPreview");
    const remBtn = document.getElementById("removeUserPfpBtn");
    if (pfpPrev) {
      if (currentUser.pfp) {
        pfpPrev.innerHTML = `<img src="${currentUser.pfp}" alt="PFP" class="cc-pfp-img" />`;
        pfpPrev.style.background = "transparent";
        if (remBtn) remBtn.style.display = "inline-block";
      } else {
        const col = currentUser.color || "#E5B82E";
        pfpPrev.textContent = currentUser.username.charAt(0).toUpperCase();
        pfpPrev.style.background = col;
        pfpPrev.style.color = isColorBright(col) ? "#111214" : "#fff";
        if (remBtn) remBtn.style.display = "none";
      }
    }

    const profColors = ["#E5B82E", "#10B981", "#3B82F6", "#8B5CF6", "#EF4444", "#06B6D4"];
    document.getElementById("setColorDots").innerHTML = profColors.map(col => `
      <button type="button" class="color-dot ${currentUser.color === col ? "active" : ""}" style="background:${col};" onclick="pickSettingsAvatarColor('${col}')"></button>
    `).join("");

    const isPreset = ACCENTS.some(a => a.main.toLowerCase() === (settings.accent || "").toLowerCase());
    document.getElementById("setAccentDots").innerHTML = `
      <label class="custom-color-box ${!isPreset ? "active" : ""}" style="background:${!isPreset ? settings.accent : "#181B22"};" title="Alege o culoare custom">
        <i data-lucide="pipette" style="width:12px; height:12px; color:${!isPreset && isColorBright(settings.accent) ? "#111214" : "#fff"}; pointer-events:none;"></i>
        <input type="color" value="${settings.accent || "#E5B82E"}" oninput="setAppAccent(this.value)" />
      </label>
      ${ACCENTS.map(a => `<button type="button" class="color-dot ${settings.accent.toLowerCase() === a.main.toLowerCase() ? "active" : ""}" style="background:${a.main};" onclick="setAppAccent('${a.main}')"></button>`).join("")}
    `;

    document.getElementById("setThemeDark").classList.toggle("active", settings.theme !== "light");
    document.getElementById("setThemeLight").classList.toggle("active", settings.theme === "light");
    document.getElementById("densNormal").classList.toggle("active", !settings.compact);
    document.getElementById("densCompact").classList.toggle("active", !!settings.compact);

    const soundToggle = document.getElementById("togSound");
    if (soundToggle) soundToggle.checked = !!settings.sound;
    if (window.lucide) lucide.createIcons();
  }

  window.handleUserPfpUpload = function (e) {
    const file = e.target.files[0]; e.target.value = "";
    compressImage(file, 160, true, async (dataUrl) => {
      currentUser.pfp = dataUrl;
      await syncProfileToSupabase();
      showAppToast("Poza de profil a fost salvată");
    });
  };

  window.removeUserPfp = async function () {
    currentUser.pfp = null;
    await syncProfileToSupabase();
    showAppToast("Poza a fost eliminată");
  };

  window.pickSettingsAvatarColor = async function (col) {
    currentUser.color = col;
    await syncProfileToSupabase();
  };

  window.saveAppProfile = async function () {
    const newStatus = document.getElementById("setStatus").value;
    currentUser.status = newStatus;
    await syncProfileToSupabase();
    showAppToast("Profil actualizat");
  };

  async function syncProfileToSupabase() {
    await window.sb.from("cc_users").update({
      color: currentUser.color,
      pfp: currentUser.pfp,
      status: currentUser.status
    }).eq("username", currentUser.username);

    if (localStorage.getItem("classchat_session")) localStorage.setItem("classchat_session", JSON.stringify(currentUser));
    if (sessionStorage.getItem("classchat_session")) sessionStorage.setItem("classchat_session", JSON.stringify(currentUser));

    updateSidebarUser();
    renderSettingsPage();
    rebuildChatList();
    renderFriendsList();
    renderChatMessages();
  }

  window.setAppTheme = function (theme) { settings.theme = theme; saveSettings(); applySettingsToDom(); renderSettingsPage(); };
  window.setAppAccent = function (hex) { settings.accent = hex; saveSettings(); applySettingsToDom(); renderSettingsPage(); };
  window.setAppSetting = function (key, val) { settings[key] = val; saveSettings(); applySettingsToDom(); renderSettingsPage(); };

  window.resetAppData = async function () {
    await window.sb.from("cc_messages").delete().neq("id", 0);
    await window.sb.from("cc_communities").delete().neq("id", "");
    localStorage.removeItem(getOpenChatsKey());
    await fetchAllFromSupabase();
    renderFriendsList();
    renderChatMessages();
    renderCommunities();
    showAppToast("Datele au fost resetate");
  };

  window.logoutApp = function () { if (typeof window.logoutDemo === "function") window.logoutDemo(); };

  function showAppToast(msg) {
    const el = document.getElementById("ccToast");
    el.textContent = msg;
    el.classList.add("show");
    setTimeout(() => el.classList.remove("show"), 2000);
  }

  /* === FLOATING TOOLTIP [data-ui-tip] === */
  const uiTipEl = document.createElement("div");
  uiTipEl.className = "cc-ui-tip";
  document.body.appendChild(uiTipEl);
  let activeTipTarget = null;

  function showUiTipFor(el) {
    const text = el.getAttribute("data-ui-tip");
    if (!text) return;
    uiTipEl.textContent = text;
    uiTipEl.classList.add("visible");
    const rect = el.getBoundingClientRect();
    const tipW = uiTipEl.offsetWidth;
    const tipH = uiTipEl.offsetHeight;
    let left = rect.left + rect.width / 2 - tipW / 2;
    let top = rect.top - tipH - 7;
    if (top < 8) top = rect.bottom + 7;
    left = Math.max(8, Math.min(left, window.innerWidth - tipW - 8));
    uiTipEl.style.left = left + "px";
    uiTipEl.style.top = top + "px";
  }

  document.addEventListener("mouseover", (e) => {
    const target = e.target.closest("[data-ui-tip]");
    if (target) { activeTipTarget = target; showUiTipFor(target); }
    else if (activeTipTarget) { activeTipTarget = null; uiTipEl.classList.remove("visible"); }
  });

  document.addEventListener("scroll", () => {
    if (activeTipTarget) { activeTipTarget = null; uiTipEl.classList.remove("visible"); }
  }, true);

  /* === AUTO-LOGIN LA REFRESH === */
  window.addEventListener("DOMContentLoaded", async () => {
    loadLocalPrefs();
    applySettingsToDom();

    let savedSession = null;
    try {
      savedSession = JSON.parse(localStorage.getItem("classchat_session") || sessionStorage.getItem("classchat_session"));
    } catch {}

    if (savedSession && savedSession.username) {
      if (typeof window.showLoader === "function") window.showLoader("Se încarcă ClassChat...");
      document.getElementById("authShell").style.display = "none";
      document.getElementById("appWorkspace").style.display = "grid";
      await window.initClassChatApp(savedSession);
      if (typeof window.hideLoader === "function") window.hideLoader();
    }
  });
})();