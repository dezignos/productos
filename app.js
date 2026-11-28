(function () {
  const STORAGE_KEY = "catalogo_preview_data";
  const fileData = window.CATALOGO_DATA || {};
  let data = fileData;

  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if ((parsed.version || 1) >= (fileData.version || 1)) {
        data = parsed;
      }
    } catch (e) {
      console.warn("No se pudo cargar borrador local:", e);
    }
  }

  const config = data.config || {};
  const allProducts = (data.productos || []).filter((p) => p.activo !== false);
  const categories = ["Todos", ...(data.categorias || [])];

  let activeCategory = "Todos";
  let searchQuery = "";
  let onlyAvailable = false;

  const storeNameEl = document.getElementById("storeName");
  const storeSubtitleEl = document.getElementById("storeSubtitle");
  const footerTextEl = document.getElementById("footerText");
  const pillsEl = document.getElementById("categoryPills");
  const gridEl = document.getElementById("productGrid");
  const emptyEl = document.getElementById("emptyState");
  const countEl = document.getElementById("resultsCount");
  const searchInput = document.getElementById("searchInput");
  const onlyAvailCheckbox = document.getElementById("onlyAvailable");

  document.title = config.nombreTienda || "Catálogo";
  storeNameEl.textContent = config.nombreTienda || "Mi Catálogo";
  storeSubtitleEl.textContent = config.subtitulo || "";
  footerTextEl.textContent = `${config.nombreTienda || "Catálogo"} · ${allProducts.length} artículos`;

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

  function formatPrice(precio) {
    const num = Number(precio);
    if (!num || num <= 0) return { text: "Consultar precio", isConsult: true };
    const moneda = config.moneda || "$";
    const formatted = num % 1 === 0
      ? num.toLocaleString("es-CO")
      : num.toLocaleString("es-CO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return { text: `${moneda}${formatted}`, isConsult: false };
  }

  function getImages(prod) {
    if (Array.isArray(prod.imagenes) && prod.imagenes.length > 0) return prod.imagenes;
    return prod.imagen ? [prod.imagen] : [];
  }

  function buildWhatsappLink(prod, includeDelivery) {
    const phone = String(config.whatsapp || "").replace(/\D/g, "");
    if (!phone) return null;
    const deliveryFee = includeDelivery ? (Number(config.domicilioValor) || 10000) : 0;
    const basePrice = Number(prod.precio) || 0;
    const total = basePrice > 0 ? basePrice + deliveryFee : 0;
    const priceInfo = formatPrice(total);
    const tallaTxt = prod.talla ? ` [Talla: ${prod.talla}]` : "";
    const priceText = priceInfo.isConsult ? "" : ` (${priceInfo.text})`;
    const delivText = includeDelivery ? " + Domicilio Medellín/Itagüí" : "";
    const msg = `${config.mensajeWhatsapp || "Hola, me interesa este artículo:"} ${prod.nombre}${tallaTxt}${delivText}${priceText}`;
    return `https://wa.me/${phone}?text=${encodeURIComponent(msg)}`;
  }

  function renderPills() {
    pillsEl.innerHTML = "";
    categories.forEach((cat) => {
      const count = cat === "Todos"
        ? allProducts.length
        : allProducts.filter((p) => p.categoria === cat).length;
      if (cat !== "Todos" && count === 0) return;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `pill${activeCategory === cat ? " active" : ""}`;
      btn.textContent = `${cat} (${count})`;
      btn.addEventListener("click", () => {
        activeCategory = cat;
        renderPills();
        renderProducts();
      });
      pillsEl.appendChild(btn);
    });
  }

  function renderProducts() {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allProducts.filter((p) => {
      if (activeCategory !== "Todos" && p.categoria !== activeCategory) return false;
      if (onlyAvailable && Number(p.stock) <= 0) return false;
      if (q) {
        const hay = `${p.nombre} ${p.categoria} ${p.talla || ""} ${p.descripcion || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    countEl.textContent = `${filtered.length} ${filtered.length === 1 ? "artículo" : "artículos"}`;
    gridEl.innerHTML = "";

    if (filtered.length === 0) {
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    filtered.forEach((prod) => {
      const inStock = Number(prod.stock) > 0;
      const priceInfo = formatPrice(prod.precio);
      const imgs = getImages(prod);
      const mainImg = sanitizeImageSrc(imgs[0] || "");
      const card = document.createElement("article");
      card.className = "card";
      card.tabIndex = 0;
      card.innerHTML = `
        <div class="card-img-wrap">
          <img src="${mainImg}" alt="${escapeHtml(prod.nombre)}" loading="lazy" />
          ${imgs.length > 1 ? `<span class="badge-photos">1/${imgs.length} fotos</span>` : ""}
          <span class="badge-stock ${inStock ? "badge-available" : "badge-out"}">
            ${inStock ? (Number(prod.stock) > 1 ? `Disponible (${prod.stock})` : "Disponible") : "No disponible"}
          </span>
        </div>
        <div class="card-body">
          <span class="card-cat">${escapeHtml(prod.categoria)}</span>
          <h2 class="card-title">${escapeHtml(prod.nombre)}</h2>
          ${prod.talla ? `<span class="size-pill">Talla: ${escapeHtml(prod.talla)}</span>` : ""}
          <div class="card-footer">
            <span class="price ${priceInfo.isConsult ? "consult" : ""}">${escapeHtml(priceInfo.text)}</span>
            <span class="btn btn-outline btn-sm">Ver</span>
          </div>
        </div>
      `;
      card.addEventListener("click", () => openModal(prod));
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openModal(prod);
        }
      });
      gridEl.appendChild(card);
    });
  }

  const modal = document.getElementById("productModal");
  const modalClose = document.getElementById("modalClose");
  const modalImg = document.getElementById("modalImg");
  const modalThumbs = document.getElementById("modalThumbs");
  const modalCat = document.getElementById("modalCat");
  const modalTitle = document.getElementById("modalTitle");
  const modalStockBadge = document.getElementById("modalStockBadge");
  const modalSizeBadge = document.getElementById("modalSizeBadge");
  const modalPrice = document.getElementById("modalPrice");
  const modalDesc = document.getElementById("modalDesc");
  const modalDeliveryBox = document.getElementById("modalDeliveryBox");
  const modalDeliveryCheck = document.getElementById("modalDeliveryCheck");
  const modalDeliveryLabel = document.getElementById("modalDeliveryLabel");
  const modalTotalLine = document.getElementById("modalTotalLine");
  const modalActions = document.getElementById("modalActions");
  let currentModalProd = null;

  function updateModalActionsAndTotal() {
    if (!currentModalProd) return;
    const prod = currentModalProd;
    const inStock = Number(prod.stock) > 0;
    const fee = Number(config.domicilioValor) || 10000;
    const includeDelivery = modalDeliveryCheck.checked;
    const basePrice = Number(prod.precio) || 0;

    if (includeDelivery && basePrice > 0) {
      modalTotalLine.textContent = `Total con domicilio: ${formatPrice(basePrice + fee).text}`;
      modalTotalLine.style.display = "block";
    } else {
      modalTotalLine.style.display = "none";
    }

    modalActions.innerHTML = "";
    const waUrl = buildWhatsappLink(prod, includeDelivery);
    if (waUrl && inStock) {
      const a = document.createElement("a");
      a.href = waUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.className = "btn btn-whatsapp";
      a.textContent = "Consultar / Pedir por WhatsApp";
      modalActions.appendChild(a);
    } else if (!inStock) {
      const span = document.createElement("div");
      span.className = "btn btn-outline";
      span.style.opacity = "0.6";
      span.style.cursor = "not-allowed";
      span.textContent = "Artículo no disponible";
      modalActions.appendChild(span);
    }
  }

  modalDeliveryCheck.addEventListener("change", updateModalActionsAndTotal);

  function openModal(prod) {
    currentModalProd = prod;
    const inStock = Number(prod.stock) > 0;
    const priceInfo = formatPrice(prod.precio);
    const imgs = getImages(prod);

    modalImg.src = sanitizeImageSrc(imgs[0] || "");
    modalImg.alt = prod.nombre;

    modalThumbs.innerHTML = "";
    if (imgs.length > 1) {
      modalThumbs.hidden = false;
      imgs.forEach((src, i) => {
        const safeSrc = sanitizeImageSrc(src);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `modal-thumb-btn${i === 0 ? " active" : ""}`;
        btn.innerHTML = `<img src="${safeSrc}" alt="Foto ${i + 1}" />`;
        btn.addEventListener("click", () => {
          modalImg.src = safeSrc;
          modalThumbs.querySelectorAll(".modal-thumb-btn").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
        });
        modalThumbs.appendChild(btn);
      });
    } else {
      modalThumbs.hidden = true;
    }

    modalCat.textContent = prod.categoria;
    modalTitle.textContent = prod.nombre;
    modalStockBadge.innerHTML = `<span class="badge-stock ${inStock ? "badge-available" : "badge-out"}" style="position:static;display:inline-block;">${inStock ? `Disponible (${prod.stock})` : "No disponible"}</span>`;
    if (prod.talla) {
      modalSizeBadge.textContent = `Talla: ${prod.talla}`;
      modalSizeBadge.hidden = false;
    } else {
      modalSizeBadge.hidden = true;
    }
    modalPrice.textContent = priceInfo.text;
    modalPrice.className = `price ${priceInfo.isConsult ? "consult" : ""}`;
    modalDesc.textContent = prod.descripcion || "";

    const fee = Number(config.domicilioValor) || 10000;
    const zona = config.domicilioZona || "Zona urbana Medellín / Itagüí";
    modalDeliveryLabel.textContent = `Incluir domicilio ${zona} (+${formatPrice(fee).text})`;
    modalDeliveryCheck.checked = false;
    modalDeliveryBox.style.display = inStock ? "flex" : "none";

    updateModalActionsAndTotal();

    modal.classList.add("open");
    document.body.style.overflow = "hidden";
  }

  function closeModal() {
    modal.classList.remove("open");
    document.body.style.overflow = "";
  }

  modalClose.addEventListener("click", closeModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && modal.classList.contains("open")) closeModal();
  });

  searchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value;
    renderProducts();
  });

  onlyAvailCheckbox.addEventListener("change", (e) => {
    onlyAvailable = e.target.checked;
    renderProducts();
  });

  renderPills();
  renderProducts();
})();
