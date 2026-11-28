(function () {
  const STORAGE_KEY = "catalogo_preview_data";
  const VAULT_DRAFT_KEY = "catalogo_admin_vault_draft";
  const GH_KEY = "catalogo_gh_config";
  const LOCK_KEY = "catalogo_auth_lock_until";
  const FAIL_KEY = "catalogo_auth_fails";
  const SESSION_PASS_KEY = "catalogo_admin_session_pw";

  let activePassword = null;
  let state = null;

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sanitizeImageSrc(src) {
    const val = String(src || "").trim();
    if (!val) return "";
    if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
      return val;
    }
    if (/^https:\/\//i.test(val)) {
      return encodeURI(val);
    }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(val) && !val.startsWith("//")) {
      return encodeURI(val);
    }
    return "";
  }

  // --- Crypto Helpers (PBKDF2 100k + AES-256-GCM) ---
  function bytesToB64(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function deriveAesKey(password, saltBytes, iterations) {
    const baseKey = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveKey"]
    );
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: saltBytes, iterations, hash: "SHA-256" },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptVault(vaultObj, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const iterations = 100000;
    const key = await deriveAesKey(password, salt, iterations);
    const plaintext = new TextEncoder().encode(JSON.stringify(vaultObj));
    const ctBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
    return {
      alg: "PBKDF2-AES-GCM",
      iter: iterations,
      salt: bytesToB64(salt),
      iv: bytesToB64(iv),
      ct: bytesToB64(new Uint8Array(ctBuf))
    };
  }

  async function decryptVault(vaultEnc, password) {
    const salt = b64ToBytes(vaultEnc.salt);
    const iv = b64ToBytes(vaultEnc.iv);
    const ct = b64ToBytes(vaultEnc.ct);
    const key = await deriveAesKey(password, salt, vaultEnc.iter || 100000);
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  function buildPublicData(fullState) {
    return {
      version: fullState.version || 1,
      config: {
        nombreTienda: fullState.config.nombreTienda || "Mi Catálogo",
        subtitulo: fullState.config.subtitulo || "",
        moneda: fullState.config.moneda || "$",
        whatsapp: fullState.config.whatsapp || "",
        mensajeWhatsapp: fullState.config.mensajeWhatsapp || "Hola, me interesa este artículo:",
        domicilioValor: Number(fullState.config.domicilioValor) || 10000,
        domicilioZona: fullState.config.domicilioZona || "Zona urbana Medellín / Itagüí"
      },
      categorias: fullState.categorias || [],
      productos: (fullState.productos || []).map((p) => ({
        id: p.id,
        nombre: p.nombre,
        categoria: p.categoria,
        talla: p.talla || "",
        precio: Number(p.precio) || 0,
        stock: Number(p.stock) || 0,
        activo: p.activo !== false,
        descripcion: p.descripcion || "",
        imagen: p.imagen || (Array.isArray(p.imagenes) ? p.imagenes[0] || "" : ""),
        imagenes: Array.isArray(p.imagenes) && p.imagenes.length > 0 ? p.imagenes : (p.imagen ? [p.imagen] : [])
      }))
    };
  }

  function extractVaultData(fullState) {
    const costos = {};
    (fullState.productos || []).forEach((p) => {
      costos[p.id] = {
        costoUsd: Number(p.costoUsd) || 0,
        envioManualCop: p.envioManualCop != null && p.envioManualCop !== "" ? Number(p.envioManualCop) : null
      };
    });
    return {
      version: fullState.version || 1,
      trm: Number(fullState.config.trm) || 3500,
      envioTotalUsd: Number(fullState.config.envioTotalUsd) || 0,
      costos,
      ventas: fullState.ventas || []
    };
  }

  function mergePublicAndVault(publicData, vaultData) {
    const pub = clone(publicData || {});
    const v = vaultData || {};
    pub.config = pub.config || {};
    pub.config.trm = v.trm != null ? Number(v.trm) : 3500;
    pub.config.envioTotalUsd = v.envioTotalUsd != null ? Number(v.envioTotalUsd) : 122;
    const costos = v.costos || {};
    pub.productos = (pub.productos || []).map((p) => {
      const c = costos[p.id] || {};
      return {
        ...p,
        costoUsd: c.costoUsd != null ? Number(c.costoUsd) : (Number(p.costoUsd) || 0),
        envioManualCop: c.envioManualCop != null ? Number(c.envioManualCop) : (p.envioManualCop != null ? Number(p.envioManualCop) : null),
        imagenes: Array.isArray(p.imagenes) && p.imagenes.length > 0 ? p.imagenes : (p.imagen ? [p.imagen] : [])
      };
    });
    pub.ventas = Array.isArray(v.ventas) ? v.ventas : (Array.isArray(pub.ventas) ? pub.ventas : []);
    return pub;
  }

  function persistDraft() {
    if (!state) return;
    try {
      const publicOnly = buildPublicData(state);
      const vaultOnly = extractVaultData(state);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(publicOnly));
      localStorage.setItem(VAULT_DRAFT_KEY, JSON.stringify(vaultOnly));
    } catch (e) {
      alert("El almacenamiento del navegador está lleno. Descarga o publica productos.js para guardar.");
    }
    renderStats();
  }

  function formatCop(val) {
    const moneda = (state && state.config && state.config.moneda) || "$";
    return `${moneda}${Math.round(Number(val) || 0).toLocaleString("es-CO")}`;
  }

  function getShippingPerUnitCop() {
    const trm = Number(state.config.trm) || 3500;
    const envioUsd = Number(state.config.envioTotalUsd) || 0;
    const totalEnvioCop = envioUsd * trm;
    const stockUnits = state.productos.reduce((acc, p) => acc + Math.max(0, Number(p.stock) || 0), 0);
    const soldUnits = state.ventas.reduce((acc, v) => acc + Math.max(0, Number(v.cantidad) || 1), 0);
    const manualCount = state.productos.filter((p) => p.envioManualCop != null).length;
    const divisor = Math.max(1, (stockUnits + soldUnits) - manualCount);
    const manualTotal = state.productos.reduce((acc, p) => acc + (p.envioManualCop != null ? Number(p.envioManualCop) : 0), 0);
    return Math.max(0, (totalEnvioCop - manualTotal) / divisor);
  }

  function getProductCostMetrics(prod) {
    const trm = Number(state.config.trm) || 3500;
    const costoCompraCop = (Number(prod.costoUsd) || 0) * trm;
    const envioCop = prod.envioManualCop != null ? Number(prod.envioManualCop) : getShippingPerUnitCop();
    const costoTotalCop = costoCompraCop + envioCop;
    const precioVenta = Number(prod.precio) || 0;
    const ganancia = precioVenta - costoTotalCop;
    const margenPct = costoTotalCop > 0 ? Math.round((ganancia / costoTotalCop) * 100) : 0;
    return { costoCompraCop, envioCop, costoTotalCop, precioVenta, ganancia, margenPct };
  }

  function readAndCompressImage(file, maxDim = 1000, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = () => reject(new Error("Archivo de imagen inválido."));
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          canvas.getContext("2d").drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // --- UI References ---
  const cfgNombre = document.getElementById("cfgNombre");
  const cfgSubtitulo = document.getElementById("cfgSubtitulo");
  const cfgMoneda = document.getElementById("cfgMoneda");
  const cfgWhatsapp = document.getElementById("cfgWhatsapp");
  const cfgTrm = document.getElementById("cfgTrm");
  const cfgEnvioUsd = document.getElementById("cfgEnvioUsd");
  const statsRow = document.getElementById("statsRow");
  const salesWrap = document.getElementById("salesWrap");
  const catChips = document.getElementById("catChips");
  const newCatInput = document.getElementById("newCatInput");
  const adminCatFilter = document.getElementById("adminCatFilter");
  const adminSearch = document.getElementById("adminSearch");
  const adminList = document.getElementById("adminList");

  function bindConfig() {
    cfgNombre.value = state.config.nombreTienda || "";
    cfgSubtitulo.value = state.config.subtitulo || "";
    cfgMoneda.value = state.config.moneda || "$";
    cfgWhatsapp.value = state.config.whatsapp || "";
    cfgTrm.value = Number(state.config.trm) || 3500;
    cfgEnvioUsd.value = Number(state.config.envioTotalUsd) || 0;

    [
      [cfgNombre, "nombreTienda", false],
      [cfgSubtitulo, "subtitulo", false],
      [cfgMoneda, "moneda", false],
      [cfgWhatsapp, "whatsapp", false],
      [cfgTrm, "trm", true],
      [cfgEnvioUsd, "envioTotalUsd", true]
    ].forEach(([el, key, isNum]) => {
      el.oninput = () => {
        state.config[key] = isNum ? Math.max(0, Number(el.value) || 0) : el.value;
        persistDraft();
        if (isNum) renderList();
      };
    });
  }

  function renderStats() {
    const trm = Number(state.config.trm) || 3500;
    const envioTotalCop = (Number(state.config.envioTotalUsd) || 0) * trm;
    const compraInvCop = state.productos.reduce((acc, p) => acc + ((Number(p.costoUsd) || 0) * trm * Math.max(0, Number(p.stock) || 0)), 0);
    const compraVendidosCop = state.ventas.reduce((acc, v) => acc + (Number(v.costoCompraCop) || 0), 0);
    const inversionTotal = compraInvCop + compraVendidosCop + envioTotalCop;

    const valorVentaInv = state.productos.reduce((acc, p) => acc + (Number(p.precio) || 0) * Math.max(0, Number(p.stock) || 0), 0);
    const totalVendido = state.ventas.reduce((acc, v) => acc + (Number(v.totalCop) || 0), 0);
    const gananciaReal = state.ventas.reduce((acc, v) => acc + (Number(v.gananciaCop) || 0), 0);
    const faltaRecuperar = inversionTotal - totalVendido;

    statsRow.innerHTML = `
      <div class="stat-card">
        <span>Inversión Total (Compra + Envío)</span>
        <strong>${formatCop(inversionTotal)}</strong>
      </div>
      <div class="stat-card">
        <span>Valor Inventario Actual</span>
        <strong>${formatCop(valorVentaInv)}</strong>
      </div>
      <div class="stat-card">
        <span>Total Vendido (${state.ventas.length} ventas)</span>
        <strong style="color:var(--primary);">${formatCop(totalVendido)}</strong>
      </div>
      <div class="stat-card">
        <span>Ganancia Neta Real</span>
        <strong style="color:${gananciaReal >= 0 ? "var(--success)" : "var(--danger)"};">${formatCop(gananciaReal)}</strong>
      </div>
      <div class="stat-card">
        <span>${faltaRecuperar > 0 ? "Falta para recuperar inversión" : "Superávit sobre inversión"}</span>
        <strong style="color:${faltaRecuperar <= 0 ? "var(--success)" : "var(--warning)"};">${formatCop(Math.abs(faltaRecuperar))}</strong>
      </div>
    `;
  }

  function renderSales() {
    if (!state.ventas || state.ventas.length === 0) {
      salesWrap.innerHTML = `<p style="color:var(--text-muted); font-size:0.88rem;">Aún no hay ventas registradas. Usa el botón <strong>"✓ Vendido"</strong> o <strong>"+ Registrar venta"</strong>.</p>`;
      return;
    }

    let sumCant = 0, sumTot = 0, sumDom = 0, sumCosto = 0, sumGan = 0;
    const rows = state.ventas.map((v, idx) => {
      sumCant += Number(v.cantidad) || 0;
      sumTot += Number(v.totalCop) || 0;
      sumDom += Number(v.domicilioCop) || 0;
      sumCosto += Number(v.costoTotalCop) || 0;
      sumGan += Number(v.gananciaCop) || 0;
      return `
        <tr>
          <td>${escapeHtml(v.fecha)}</td>
          <td><strong>${escapeHtml(v.nombre)}</strong>${v.talla ? ` <small style="color:var(--primary);">(${escapeHtml(v.talla)})</small>` : ""}${v.nota ? `<br><small style="color:var(--text-muted);">${escapeHtml(v.nota)}</small>` : ""}</td>
          <td>${v.cantidad}</td>
          <td>${formatCop(v.totalCop)}${v.domicilioCop ? `<br><small style="color:var(--text-muted);">incl. dom. ${formatCop(v.domicilioCop)}</small>` : ""}</td>
          <td>${formatCop(v.costoTotalCop)}</td>
          <td style="font-weight:600; color:${v.gananciaCop >= 0 ? "var(--success)" : "var(--danger)"};">${formatCop(v.gananciaCop)}</td>
          <td><button type="button" class="btn btn-outline btn-sm" data-del-sale="${idx}" style="color:var(--danger);">Anular</button></td>
        </tr>
      `;
    }).join("");

    salesWrap.innerHTML = `
      <table class="sales-table">
        <thead>
          <tr>
            <th>Fecha y hora</th>
            <th>Artículo / Nota</th>
            <th>Cant.</th>
            <th>Cobrado</th>
            <th>Costo Real</th>
            <th>Ganancia</th>
            <th></th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr style="font-weight:700; background:rgba(172,106,255,0.08);">
            <td>TOTALES</td>
            <td>${state.ventas.length} venta(s)${sumDom > 0 ? ` · Domicilios: ${formatCop(sumDom)}` : ""}</td>
            <td>${sumCant}</td>
            <td>${formatCop(sumTot)}</td>
            <td>${formatCop(sumCosto)}</td>
            <td style="color:${sumGan >= 0 ? "var(--success)" : "var(--danger)"};">${formatCop(sumGan)}</td>
            <td></td>
          </tr>
        </tfoot>
      </table>
    `;

    salesWrap.querySelectorAll("[data-del-sale]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.delSale);
        const venta = state.ventas[idx];
        if (!confirm(`¿Anular la venta de "${venta.nombre}"?`)) return;
        const prod = state.productos.find((p) => p.id === venta.prodId);
        if (prod && confirm("¿Devolver las unidades al stock?")) {
          prod.stock = (Number(prod.stock) || 0) + (Number(venta.cantidad) || 1);
        }
        state.ventas.splice(idx, 1);
        persistDraft();
        renderSales();
        renderList();
      });
    });
  }

  document.getElementById("btnClearSales").addEventListener("click", () => {
    if (state.ventas.length === 0) return;
    if (!confirm("¿Borrar todo el historial de ventas?")) return;
    state.ventas = [];
    persistDraft();
    renderSales();
  });

  document.getElementById("btnExportCsv").addEventListener("click", () => {
    const salesRows = [[
      "Fecha y Hora", "Artículo", "Talla", "Cantidad",
      "Precio Artículo (COP)", "Domicilio Medellín/Itagüí (COP)",
      "Total Cobrado (COP)", "Costo Real (COP)", "Ganancia Neta (COP)", "Nota"
    ]];

    state.ventas.forEach((v) => {
      const dom = Math.round(v.domicilioCop || 0);
      const tot = Math.round(v.totalCop || 0);
      const art = Math.round(v.subtotalCop != null ? v.subtotalCop : (tot - dom));
      const cos = Math.round(v.costoTotalCop || 0);
      const gan = Math.round(v.gananciaCop || 0);
      salesRows.push([
        String(v.fecha || ""),
        String(v.nombre || ""),
        String(v.talla || ""),
        Number(v.cantidad) || 0,
        art, dom, tot, cos, gan,
        String(v.nota || "")
      ]);
    });

    if (state.ventas.length > 0) {
      const lastRow = state.ventas.length + 1;
      salesRows.push([
        "TOTALES", "", "",
        { formula: `SUM(D2:D${lastRow})`, style: 1 },
        { formula: `SUM(E2:E${lastRow})`, style: 2 },
        { formula: `SUM(F2:F${lastRow})`, style: 2 },
        { formula: `SUM(G2:G${lastRow})`, style: 2 },
        { formula: `SUM(H2:H${lastRow})`, style: 2 },
        { formula: `SUM(I2:I${lastRow})`, style: 2 },
        ""
      ]);
    }

    const invRows = [[
      "ID", "Artículo", "Categoría", "Talla", "Stock",
      "Costo EE.UU. (USD)", "Costo Compra (COP)", "Envío Asignado (COP)",
      "Costo Real Total (COP)", "Precio Venta (COP)", "Ganancia Estimada (COP)"
    ]];

    state.productos.forEach((p) => {
      const m = getProductCostMetrics(p);
      invRows.push([
        String(p.id || ""),
        String(p.nombre || ""),
        String(p.categoria || ""),
        String(p.talla || ""),
        Number(p.stock) || 0,
        Number(p.costoUsd) || 0,
        Math.round(m.costoCompraCop),
        Math.round(m.envioCop),
        Math.round(m.costoTotalCop),
        Math.round(m.precioVenta),
        Math.round(m.ganancia)
      ]);
    });

    const filename = `contabilidad_${new Date().toISOString().slice(0, 10)}.xlsx`;
    window.XlsxExport.download(filename, [
      { name: "Ventas", rows: salesRows },
      { name: "Inventario", rows: invRows }
    ]);
  });

  function renderCategories() {
    const cats = state.categorias || [];
    const currentFilter = adminCatFilter.value || "Todas";
    adminCatFilter.innerHTML = ["Todas", ...cats]
      .map((c) => `<option value="${escapeHtml(c)}" ${c === currentFilter ? "selected" : ""}>${escapeHtml(c)}</option>`)
      .join("");

    catChips.innerHTML = "";
    cats.forEach((cat) => {
      const count = state.productos.filter((p) => p.categoria === cat).length;
      const chip = document.createElement("div");
      chip.className = "cat-chip";
      chip.innerHTML = `
        <span>${escapeHtml(cat)} (${count})</span>
        <button type="button" title="Renombrar categoría" data-act="rename">&#9998;</button>
        <button type="button" title="Eliminar categoría" data-act="del">&times;</button>
      `;
      chip.querySelector('[data-act="rename"]').addEventListener("click", () => {
        const nuevo = prompt(`Nuevo nombre para "${cat}":`, cat);
        if (!nuevo || !nuevo.trim() || nuevo.trim() === cat) return;
        const clean = nuevo.trim();
        if (state.categorias.includes(clean)) {
          alert("Esa categoría ya existe.");
          return;
        }
        state.categorias = state.categorias.map((c) => (c === cat ? clean : c));
        state.productos.forEach((p) => { if (p.categoria === cat) p.categoria = clean; });
        persistDraft();
        renderCategories();
        renderList();
      });
      chip.querySelector('[data-act="del"]').addEventListener("click", () => {
        if (count > 0 && !confirm(`Hay ${count} artículo(s) en "${cat}". ¿Eliminar la categoría?`)) return;
        state.categorias = state.categorias.filter((c) => c !== cat);
        persistDraft();
        renderCategories();
        renderList();
      });
      catChips.appendChild(chip);
    });
  }

  document.getElementById("btnAddCat").addEventListener("click", () => {
    const val = newCatInput.value.trim();
    if (!val) return;
    if (!state.categorias.includes(val)) {
      state.categorias.push(val);
      persistDraft();
      renderCategories();
      renderList();
    }
    newCatInput.value = "";
  });

  function updateProfitBar(barEl, prod) {
    const m = getProductCostMetrics(prod);
    const cls = m.ganancia <= 0 ? "profit-bad" : m.margenPct < 20 ? "profit-low" : "profit-good";
    barEl.innerHTML = `
      <span>Compra: <strong>${formatCop(m.costoCompraCop)}</strong></span>
      <span>+ Envío: <strong>${formatCop(m.envioCop)}</strong></span>
      <span>= Costo Real: <strong>${formatCop(m.costoTotalCop)}</strong></span>
      <span class="profit-pill ${cls}">Ganancia: ${formatCop(m.ganancia)} (${m.margenPct}%)</span>
    `;
  }

  function renderList() {
    const q = adminSearch.value.trim().toLowerCase();
    const cat = adminCatFilter.value || "Todas";

    const filtered = state.productos.filter((p) => {
      if (cat !== "Todas" && p.categoria !== cat) return false;
      if (q && !`${p.nombre} ${p.talla || ""} ${p.descripcion || ""} ${p.categoria}`.toLowerCase().includes(q)) return false;
      return true;
    });

    adminList.innerHTML = "";
    if (filtered.length === 0) {
      adminList.innerHTML = `<div class="empty-state">No hay artículos que coincidan.</div>`;
      return;
    }

    filtered.forEach((prod) => {
      const idx = state.productos.indexOf(prod);
      const row = document.createElement("div");
      row.className = "admin-item";
      if (!Array.isArray(prod.imagenes) || prod.imagenes.length === 0) {
        prod.imagenes = prod.imagen ? [prod.imagen] : [];
      }
      const imgSrc = sanitizeImageSrc(prod.imagenes[0] || prod.imagen || "");
      const catsList = state.categorias.includes(prod.categoria) ? state.categorias : [prod.categoria, ...state.categorias];
      const catOptions = catsList
        .map((c) => `<option value="${escapeHtml(c)}" ${c === prod.categoria ? "selected" : ""}>${escapeHtml(c)}</option>`)
        .join("");

      const miniThumbsHtml = prod.imagenes.map((src, imgIdx) => {
        const u = sanitizeImageSrc(src);
        return `
          <div class="admin-mini-thumb" title="Foto ${imgIdx + 1}">
            <img src="${u}" alt="Foto ${imgIdx + 1}" />
            ${prod.imagenes.length > 1 ? `<button type="button" data-del-img="${imgIdx}" title="Quitar foto">&times;</button>` : ""}
          </div>
        `;
      }).join("");

      row.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:6px; align-items:stretch;">
          <img class="admin-thumb" src="${imgSrc}" alt="${escapeHtml(prod.nombre)}" />
          <div class="admin-thumbs-row">${miniThumbsHtml}</div>
          <label class="btn btn-outline btn-sm" style="cursor:pointer; text-align:center; font-size:0.75rem;">
            + Foto (detrás/otra)
            <input type="file" accept="image/*" data-action="add-photo" hidden />
          </label>
          <button type="button" class="btn btn-sale btn-sm" data-action="sell" ${Number(prod.stock) <= 0 ? "disabled" : ""}>
            &#10003; Vendido
          </button>
          <button type="button" class="btn btn-outline btn-sm" data-action="mark-out" style="font-size:0.75rem; color:${Number(prod.stock) <= 0 ? "var(--danger)" : "var(--text-muted)"};">
            ${Number(prod.stock) <= 0 ? "No disponible" : "Marcar agotado"}
          </button>
        </div>
        <div class="admin-fields">
          <div class="field">
            <label>Nombre</label>
            <input type="text" data-field="nombre" value="${escapeHtml(prod.nombre)}" />
          </div>
          <div class="field">
            <label>Categoría</label>
            <select data-field="categoria">${catOptions}</select>
          </div>
          <div class="field">
            <label>Talla</label>
            <input type="text" data-field="talla" placeholder="Ej. S, M, L, XL" value="${escapeHtml(prod.talla || "")}" />
          </div>
          <div class="field">
            <label>Costo EE.UU. (USD)</label>
            <input type="number" min="0" step="any" inputmode="decimal" data-field="costoUsd" value="${Number(prod.costoUsd) || 0}" />
          </div>
          <div class="field">
            <label>Precio Venta (${escapeHtml(state.config.moneda || "$")})</label>
            <input type="number" min="0" step="any" inputmode="decimal" data-field="precio" value="${Number(prod.precio) || 0}" />
          </div>
          <div class="field">
            <label>Envío manual COP (vacío = auto)</label>
            <input type="number" min="0" step="any" inputmode="decimal" data-field="envioManualCop" placeholder="Auto" value="${prod.envioManualCop != null ? prod.envioManualCop : ""}" />
          </div>
          <div class="field">
            <label>Stock / Inventario</label>
            <div class="stock-control">
              <button type="button" class="btn btn-outline btn-sm" data-action="dec">-</button>
              <input type="number" min="0" step="1" inputmode="numeric" data-field="stock" value="${Number(prod.stock) || 0}" />
              <button type="button" class="btn btn-outline btn-sm" data-action="inc">+</button>
            </div>
          </div>
          <div class="profit-bar"></div>
          <div class="field" style="grid-column: 1 / -1;">
            <label>Descripción</label>
            <input type="text" data-field="descripcion" value="${escapeHtml(prod.descripcion || "")}" />
          </div>
          <div class="field" style="grid-column: 1 / -1; flex-direction:row; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <label class="toggle-label" style="font-size:0.85rem; color:var(--text);">
              <input type="checkbox" data-field="activo" ${prod.activo !== false ? "checked" : ""} />
              Visible en la tienda
            </label>
            <div class="toolbar" style="gap:6px;">
              <button type="button" class="btn btn-outline btn-sm" data-action="up" title="Subir posición" ${idx === 0 ? "disabled" : ""}>&#8593;</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="down" title="Bajar posición" ${idx === state.productos.length - 1 ? "disabled" : ""}>&#8595;</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="dup">Duplicar</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="delete" style="color:var(--danger);">Eliminar</button>
            </div>
          </div>
        </div>
      `;

      const profitBar = row.querySelector(".profit-bar");
      updateProfitBar(profitBar, prod);

      row.querySelectorAll("[data-field]").forEach((input) => {
        const field = input.dataset.field;
        const handler = () => {
          if (field === "activo") {
            prod.activo = input.checked;
          } else if (field === "envioManualCop") {
            prod.envioManualCop = input.value === "" ? null : Math.max(0, Number(input.value) || 0);
          } else if (field === "precio" || field === "stock" || field === "costoUsd") {
            prod[field] = Math.max(0, Number(input.value) || 0);
          } else {
            prod[field] = input.value;
          }
          persistDraft();
          updateProfitBar(profitBar, prod);
        };
        input.addEventListener(input.type === "checkbox" || input.tagName === "SELECT" ? "change" : "input", handler);
      });

      row.querySelector('[data-action="add-photo"]').addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const dataUrl = await readAndCompressImage(file);
          prod.imagenes.push(dataUrl);
          prod.imagen = prod.imagenes[0];
          persistDraft();
          renderList();
        } catch (err) {
          alert(err.message);
        }
      });

      row.querySelectorAll("[data-del-img]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const imgIdx = Number(btn.dataset.delImg);
          if (prod.imagenes.length <= 1) return;
          prod.imagenes.splice(imgIdx, 1);
          prod.imagen = prod.imagenes[0] || "";
          persistDraft();
          renderList();
        });
      });

      row.querySelector('[data-action="mark-out"]').addEventListener("click", () => {
        prod.stock = 0;
        persistDraft();
        renderList();
      });

      row.querySelector('[data-action="sell"]').addEventListener("click", () => openSaleModal(prod));

      const stockInput = row.querySelector('input[data-field="stock"]');
      row.querySelector('[data-action="dec"]').addEventListener("click", () => {
        prod.stock = Math.max(0, (Number(prod.stock) || 0) - 1);
        stockInput.value = prod.stock;
        persistDraft();
      });
      row.querySelector('[data-action="inc"]').addEventListener("click", () => {
        prod.stock = (Number(prod.stock) || 0) + 1;
        stockInput.value = prod.stock;
        persistDraft();
      });
      row.querySelector('[data-action="up"]').addEventListener("click", () => {
        if (idx <= 0) return;
        [state.productos[idx - 1], state.productos[idx]] = [state.productos[idx], state.productos[idx - 1]];
        persistDraft();
        renderList();
      });
      row.querySelector('[data-action="down"]').addEventListener("click", () => {
        if (idx >= state.productos.length - 1) return;
        [state.productos[idx + 1], state.productos[idx]] = [state.productos[idx], state.productos[idx + 1]];
        persistDraft();
        renderList();
      });
      row.querySelector('[data-action="dup"]').addEventListener("click", () => {
        const copy = clone(prod);
        copy.id = "prod-" + Date.now();
        copy.nombre = `${prod.nombre} (Copia)`;
        state.productos.splice(idx + 1, 0, copy);
        persistDraft();
        renderList();
      });
      row.querySelector('[data-action="delete"]').addEventListener("click", () => {
        if (!confirm(`¿Eliminar "${prod.nombre}" de la lista?`)) return;
        state.productos = state.productos.filter((item) => item.id !== prod.id);
        persistDraft();
        renderCategories();
        renderList();
      });

      adminList.appendChild(row);
    });
  }

  // --- Sale Modal ---
  const saleModal = document.getElementById("saleModal");
  const saleSelectWrap = document.getElementById("saleSelectWrap");
  const saleProdSelect = document.getElementById("saleProdSelect");
  const saleProdLabel = document.getElementById("saleProdLabel");
  const salePrecio = document.getElementById("salePrecio");
  const saleCantidad = document.getElementById("saleCantidad");
  const saleNota = document.getElementById("saleNota");
  const saleDomicilio = document.getElementById("saleDomicilio");
  const salePreviewProfit = document.getElementById("salePreviewProfit");
  let activeSaleProd = null;

  function updateSalePreview() {
    if (!activeSaleProd) return;
    const m = getProductCostMetrics(activeSaleProd);
    const qty = Math.max(1, Number(saleCantidad.value) || 1);
    const subtotal = (Number(salePrecio.value) || 0) * qty;
    const domicilioCop = saleDomicilio.checked ? (Number(state.config.domicilioValor) || 10000) : 0;
    const totalCobrado = subtotal + domicilioCop;
    const costoTotal = m.costoTotalCop * qty;
    const ganancia = subtotal - costoTotal;
    const cls = ganancia >= 0 ? "profit-good" : "profit-bad";
    salePreviewProfit.innerHTML = `
      <span>Total cobrado: <strong>${formatCop(totalCobrado)}</strong></span>
      <span>Costo real: <strong>${formatCop(costoTotal)}</strong></span>
      <span class="profit-pill ${cls}">Ganancia artículo: ${formatCop(ganancia)}</span>
    `;
  }

  function applySaleProduct(prod) {
    activeSaleProd = prod;
    saleProdLabel.textContent = `${prod.nombre}${prod.talla ? " (Talla: " + prod.talla + ")" : ""} · Stock: ${prod.stock}`;
    salePrecio.value = Number(prod.precio) || 0;
    saleCantidad.value = "1";
    saleCantidad.max = String(Math.max(1, Number(prod.stock) || 1));
    updateSalePreview();
  }

  function openSaleModal(prod) {
    if (prod) {
      saleSelectWrap.style.display = "none";
      applySaleProduct(prod);
    } else {
      const avail = state.productos.filter((p) => Number(p.stock) > 0);
      if (avail.length === 0) {
        alert("No hay artículos con stock disponible.");
        return;
      }
      saleSelectWrap.style.display = "flex";
      saleProdSelect.innerHTML = avail
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.nombre)}${p.talla ? " (" + escapeHtml(p.talla) + ")" : ""} · Stock: ${p.stock}</option>`)
        .join("");
      applySaleProduct(avail[0]);
    }
    saleNota.value = "";
    saleDomicilio.checked = false;
    updateSalePreview();
    saleModal.classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeSaleModal() {
    saleModal.classList.remove("open");
    document.body.style.overflow = "";
    activeSaleProd = null;
  }

  saleProdSelect.addEventListener("change", () => {
    const found = state.productos.find((p) => p.id === saleProdSelect.value);
    if (found) applySaleProduct(found);
  });
  document.getElementById("btnNewSaleFromTable").addEventListener("click", () => openSaleModal(null));
  salePrecio.addEventListener("input", updateSalePreview);
  saleCantidad.addEventListener("input", updateSalePreview);
  saleDomicilio.addEventListener("change", updateSalePreview);
  document.getElementById("saleClose").addEventListener("click", closeSaleModal);
  document.getElementById("saleCancel").addEventListener("click", closeSaleModal);
  saleModal.addEventListener("click", (e) => { if (e.target === saleModal) closeSaleModal(); });

  document.getElementById("saleConfirm").addEventListener("click", () => {
    if (!activeSaleProd) return;
    const qty = Math.max(1, Number(saleCantidad.value) || 1);
    const unitPrice = Math.max(0, Number(salePrecio.value) || 0);
    const m = getProductCostMetrics(activeSaleProd);
    const subtotalCop = unitPrice * qty;
    const domicilioCop = saleDomicilio.checked ? (Number(state.config.domicilioValor) || 10000) : 0;
    const totalCop = subtotalCop + domicilioCop;
    const costoTotalCop = m.costoTotalCop * qty;
    const costoCompraCop = m.costoCompraCop * qty;
    const gananciaCop = subtotalCop - costoTotalCop;
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const fecha = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    state.ventas.unshift({
      id: "v-" + Date.now(),
      prodId: activeSaleProd.id,
      nombre: activeSaleProd.nombre,
      talla: activeSaleProd.talla || "",
      fecha,
      cantidad: qty,
      subtotalCop,
      domicilioCop,
      totalCop,
      costoCompraCop,
      costoTotalCop,
      gananciaCop,
      nota: saleNota.value.trim()
    });

    activeSaleProd.stock = Math.max(0, (Number(activeSaleProd.stock) || 0) - qty);
    persistDraft();
    renderSales();
    renderList();
    closeSaleModal();
  });

  // --- New Product Modal ---
  const npModal = document.getElementById("newProdModal");
  const npNombre = document.getElementById("npNombre");
  const npCategoria = document.getElementById("npCategoria");
  const npTalla = document.getElementById("npTalla");
  const npCostoUsd = document.getElementById("npCostoUsd");
  const npPrecio = document.getElementById("npPrecio");
  const npStock = document.getElementById("npStock");
  const npDesc = document.getElementById("npDesc");
  const npFile = document.getElementById("npFile");
  const npFileStatus = document.getElementById("npFileStatus");
  const npImagen = document.getElementById("npImagen");
  let npUploadedDataUrl = "";

  function openNewProdModal() {
    npNombre.value = "";
    npTalla.value = "";
    npCostoUsd.value = "0";
    npPrecio.value = "0";
    npStock.value = "1";
    npDesc.value = "";
    npImagen.value = "";
    npFile.value = "";
    npUploadedDataUrl = "";
    npFileStatus.textContent = "Sin archivo seleccionado";
    npCategoria.innerHTML = (state.categorias || [])
      .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
      .join("");
    npModal.classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeNewProdModal() {
    npModal.classList.remove("open");
    document.body.style.overflow = "";
  }

  npFile.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    npFileStatus.textContent = "Procesando...";
    try {
      npUploadedDataUrl = await readAndCompressImage(file);
      npFileStatus.textContent = `Foto lista: ${file.name}`;
    } catch (err) {
      npFileStatus.textContent = "Error al cargar";
      alert(err.message);
    }
  });

  document.getElementById("btnAddProduct").addEventListener("click", openNewProdModal);
  document.getElementById("newProdClose").addEventListener("click", closeNewProdModal);
  document.getElementById("npCancel").addEventListener("click", closeNewProdModal);
  npModal.addEventListener("click", (e) => { if (e.target === npModal) closeNewProdModal(); });

  document.getElementById("npSave").addEventListener("click", () => {
    const nombre = npNombre.value.trim();
    if (!nombre) {
      alert("Escribe un nombre para el artículo.");
      return;
    }
    const imagen = sanitizeImageSrc(npUploadedDataUrl || npImagen.value.trim());
    if (!imagen) {
      alert("Sube una foto válida o escribe una ruta segura.");
      return;
    }
    state.productos.unshift({
      id: "prod-" + Date.now(),
      nombre,
      categoria: npCategoria.value || state.categorias[0] || "Accesorios",
      talla: npTalla.value.trim(),
      costoUsd: Math.max(0, Number(npCostoUsd.value) || 0),
      envioManualCop: null,
      precio: Math.max(0, Number(npPrecio.value) || 0),
      stock: Math.max(0, Number(npStock.value) || 0),
      activo: true,
      descripcion: npDesc.value.trim(),
      imagen,
      imagenes: [imagen]
    });
    persistDraft();
    renderCategories();
    renderList();
    closeNewProdModal();
  });

  // --- Import / Export / Publish ---
  async function buildHardenedExportCode() {
    if (!activePassword) {
      throw new Error("Sesión sin clave activa para cifrar la bóveda.");
    }
    const publicData = buildPublicData(state);
    const vaultEnc = await encryptVault(extractVaultData(state), activePassword);
    return `window.CATALOGO_DATA = ${JSON.stringify(publicData, null, 2)};\nwindow.ADMIN_VAULT = ${JSON.stringify(vaultEnc, null, 2)};\n`;
  }

  document.getElementById("importFile").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const text = String(ev.target.result || "").trim();
        const catMatch = text.match(/window\.CATALOGO_DATA\s*=\s*(\{[\s\S]*?\});/);
        const vaultMatch = text.match(/window\.ADMIN_VAULT\s*=\s*(\{[\s\S]*?\});/);
        let parsedPub = null;
        if (catMatch) {
          parsedPub = JSON.parse(catMatch[1]);
        } else {
          const clean = text.replace(/^\s*window\.CATALOGO_DATA\s*=\s*/, "").replace(/;\s*$/, "");
          parsedPub = JSON.parse(clean);
        }
        if (!parsedPub || !Array.isArray(parsedPub.productos)) {
          throw new Error("Formato de productos.js inválido.");
        }
        let vaultDec = null;
        if (vaultMatch && activePassword) {
          vaultDec = await decryptVault(JSON.parse(vaultMatch[1]), activePassword);
        }
        state = mergePublicAndVault(parsedPub, vaultDec);
        persistDraft();
        bindConfig();
        renderStats();
        renderSales();
        renderCategories();
        renderList();
        alert(`Se cargaron ${state.productos.length} artículos correctamente.`);
      } catch (err) {
        alert("No se pudo cargar el archivo: " + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  document.getElementById("btnReset").addEventListener("click", async () => {
    if (!confirm("¿Descartar cambios del borrador y recargar el archivo productos.js original?")) return;
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(VAULT_DRAFT_KEY);
    let vaultDec = null;
    if (window.ADMIN_VAULT && activePassword) {
      vaultDec = await decryptVault(window.ADMIN_VAULT, activePassword);
    }
    state = mergePublicAndVault(window.CATALOGO_DATA, vaultDec);
    bindConfig();
    renderStats();
    renderSales();
    renderCategories();
    renderList();
  });

  document.getElementById("btnCopyCode").addEventListener("click", async () => {
    try {
      const code = await buildHardenedExportCode();
      await navigator.clipboard.writeText(code);
      alert("Código cifrado de productos.js copiado al portapapeles.");
    } catch (err) {
      alert("No se pudo copiar: " + err.message);
    }
  });

  document.getElementById("btnDownload").addEventListener("click", async () => {
    try {
      state.version = (Number(state.version) || 1) + 1;
      persistDraft();
      const code = await buildHardenedExportCode();
      const blob = new Blob([code], { type: "application/javascript;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "productos.js";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert("Error al generar archivo: " + err.message);
    }
  });

  // --- GitHub Live Publish ---
  const ghOwner = document.getElementById("ghOwner");
  const ghRepo = document.getElementById("ghRepo");
  const ghBranch = document.getElementById("ghBranch");
  const ghPath = document.getElementById("ghPath");
  const ghToken = document.getElementById("ghToken");
  const ghStatus = document.getElementById("ghStatus");
  const btnPublishLive = document.getElementById("btnPublishLive");

  function loadGhConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem(GH_KEY) || "{}");
      ghOwner.value = saved.owner || "";
      ghRepo.value = saved.repo || "";
      ghBranch.value = saved.branch || "main";
      ghPath.value = saved.path || "productos.js";
      ghToken.value = saved.token || "";
    } catch {}
  }

  function saveGhConfig() {
    localStorage.setItem(GH_KEY, JSON.stringify({
      owner: ghOwner.value.trim(),
      repo: ghRepo.value.trim(),
      branch: ghBranch.value.trim() || "main",
      path: ghPath.value.trim() || "productos.js",
      token: ghToken.value.trim()
    }));
  }

  [ghOwner, ghRepo, ghBranch, ghPath, ghToken].forEach((el) => el.addEventListener("input", saveGhConfig));

  function toBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  btnPublishLive.addEventListener("click", async () => {
    const owner = ghOwner.value.trim();
    const repo = ghRepo.value.trim();
    const branch = ghBranch.value.trim() || "main";
    const path = ghPath.value.trim() || "productos.js";
    const token = ghToken.value.trim();

    if (!owner || !repo || !token) {
      document.getElementById("ghPanel").scrollIntoView({ behavior: "smooth" });
      ghStatus.textContent = "Completa Usuario, Repositorio y Token primero";
      ghStatus.style.color = "var(--warning)";
      if (!owner) ghOwner.focus();
      else if (!repo) ghRepo.focus();
      else ghToken.focus();
      return;
    }

    btnPublishLive.disabled = true;
    btnPublishLive.textContent = "Publicando...";
    ghStatus.textContent = "Cifrando y subiendo a GitHub...";
    ghStatus.style.color = "var(--text-muted)";

    try {
      state.version = (Number(state.version) || 1) + 1;
      persistDraft();
      const exportCode = await buildHardenedExportCode();

      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
      const headers = {
        "Authorization": `Bearer ${token}`,
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json"
      };

      let sha = undefined;
      const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
      if (getRes.ok) {
        const existing = await getRes.json();
        sha = existing.sha;
      } else if (getRes.status !== 404) {
        const errBody = await getRes.json().catch(() => ({}));
        throw new Error(errBody.message || `Error HTTP ${getRes.status}`);
      }

      const body = {
        message: `Actualizar catalogo cifrado (${new Date().toLocaleString("es-CO")})`,
        content: toBase64Utf8(exportCode),
        branch
      };
      if (sha) body.sha = sha;

      const putRes = await fetch(apiUrl, { method: "PUT", headers, body: JSON.stringify(body) });
      if (!putRes.ok) {
        const errBody = await putRes.json().catch(() => ({}));
        throw new Error(errBody.message || `Error HTTP ${putRes.status}`);
      }

      ghStatus.textContent = "¡Publicado! Cloudflare actualizará en ~30s";
      ghStatus.style.color = "var(--success)";
      alert("¡Cambios publicados en vivo con bóveda cifrada! Cloudflare actualizará tu tienda en ~30 segundos.");
    } catch (err) {
      ghStatus.textContent = `Error: ${err.message}`;
      ghStatus.style.color = "var(--danger)";
      alert("No se pudo publicar: " + err.message);
    } finally {
      btnPublishLive.disabled = false;
      btnPublishLive.textContent = "Publicar en vivo";
    }
  });

  // --- Auth Gate with Brute-Force Protection & Vault Decryption ---
  const authGate = document.getElementById("authGate");
  const adminHeader = document.getElementById("adminHeader");
  const adminMain = document.getElementById("adminMain");
  const authForm = document.getElementById("authForm");
  const authPin = document.getElementById("authPin");
  const authRemember = document.getElementById("authRemember");
  const authError = document.getElementById("authError");
  const defaultPinNotice = document.getElementById("defaultPinNotice");

  async function initUnlockedSession(password) {
    const filePublic = window.CATALOGO_DATA || {};
    let vaultData = null;

    if (window.ADMIN_VAULT) {
      vaultData = await decryptVault(window.ADMIN_VAULT, password);
    }

    // Merge newer local draft if present
    try {
      const savedPub = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      const savedVault = JSON.parse(localStorage.getItem(VAULT_DRAFT_KEY) || "null");
      if (savedPub && (savedPub.version || 1) >= (filePublic.version || 1)) {
        state = mergePublicAndVault(savedPub, savedVault || vaultData);
      } else {
        state = mergePublicAndVault(filePublic, vaultData);
      }
    } catch {
      state = mergePublicAndVault(filePublic, vaultData);
    }

    activePassword = password;
    if (defaultPinNotice) {
      defaultPinNotice.style.display = password === "2026" ? "block" : "none";
    }

    loadGhConfig();
    bindConfig();
    renderStats();
    renderSales();
    renderCategories();
    renderList();

    adminSearch.addEventListener("input", renderList);
    adminCatFilter.addEventListener("change", renderList);

    authGate.style.display = "none";
    adminHeader.style.display = "";
    adminMain.style.display = "";
  }

  function lockPanel() {
    activePassword = null;
    sessionStorage.removeItem(SESSION_PASS_KEY);
    authPin.value = "";
    authError.style.display = "none";
    adminHeader.style.display = "none";
    adminMain.style.display = "none";
    authGate.style.display = "flex";
  }

  document.getElementById("btnLockAdmin").addEventListener("click", lockPanel);

  document.getElementById("btnSetPin").addEventListener("click", () => {
    const val = document.getElementById("cfgNewPin").value.trim();
    if (val.length < 6) {
      alert("Por seguridad (SecOps), usa una clave de al menos 6 caracteres.");
      return;
    }
    activePassword = val;
    if (authRemember.checked) {
      sessionStorage.setItem(SESSION_PASS_KEY, val);
    }
    if (defaultPinNotice) defaultPinNotice.style.display = "none";
    document.getElementById("cfgNewPin").value = "";
    alert("Nueva clave lista. Pulsa 'Publicar en vivo' ahora para re-cifrar tu bóveda con la nueva clave.");
  });

  authForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const lockUntil = Number(localStorage.getItem(LOCK_KEY) || 0);
    const now = Date.now();
    if (now < lockUntil) {
      const secs = Math.ceil((lockUntil - now) / 1000);
      authError.textContent = `Demasiados intentos fallidos. Espera ${secs}s.`;
      authError.style.display = "block";
      return;
    }

    const entered = authPin.value;
    try {
      await initUnlockedSession(entered);
      localStorage.removeItem(FAIL_KEY);
      localStorage.removeItem(LOCK_KEY);
      if (authRemember.checked) {
        sessionStorage.setItem(SESSION_PASS_KEY, entered);
      }
    } catch {
      const fails = Number(localStorage.getItem(FAIL_KEY) || 0) + 1;
      localStorage.setItem(FAIL_KEY, String(fails));
      if (fails >= 5) {
        localStorage.setItem(LOCK_KEY, String(Date.now() + 60000));
        authError.textContent = "5 intentos fallidos. Bloqueado por 60 segundos.";
      } else {
        authError.textContent = `Clave incorrecta (${fails}/5 intentos).`;
      }
      authError.style.display = "block";
      authPin.select();
    }
  });

  // Auto-restore only from sessionStorage (clears when tab/browser closes)
  const cachedSessionPw = sessionStorage.getItem(SESSION_PASS_KEY);
  if (cachedSessionPw) {
    initUnlockedSession(cachedSessionPw).catch(() => {
      sessionStorage.removeItem(SESSION_PASS_KEY);
    });
  }
})();
