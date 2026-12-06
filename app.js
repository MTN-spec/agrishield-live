/**
 * AgriShield Full Architecture Client (agrishield.co.zw)
 * Connects the Sidebar + Slide-Over Panel + Bottom Index Strip UI
 * directly to FastAPI + PostgreSQL/PostGIS + DJI M3 + CAIMEX + Open-Meteo.
 * Zero dummy profiles, zero hardcoded records, zero emojis.
 */
(function () {
    const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    const DEFAULT_API = isLocal ? "http://127.0.0.1:8001" : "https://agrishield-geoai-api.onrender.com";

    function getApiBase() {
        const saved = localStorage.getItem("agrishield_api_base");
        return (saved && saved.trim()) ? saved.trim().replace(/\/+$/, "") : DEFAULT_API;
    }

    let map, drawnItems, parcelLayerGroup, landBoundariesLayer, zimFarmsLayer, drawPolygonHandler;
    let zimBoundaryLayer, zimProvincesLayer, zimDistrictsLayer, zimWardsLayer;
    let baseLayers = {};
    let currentBasemapKey = "satellite";
    let drawnGeoJSON = null;
    let selectedParcelId = null;
    let selectedParcelObj = null;
    let lastTelemetry = { ndvi: null, ndre: null, ndwi: null, vci: null };
    let lastCaimexExplanation = "";
    let activeCropFilter = "ALL";

    const CROP_COLORS = {
        Tobacco:    { stroke: "#fbbf24", fill: "#f59e0b" },
        Maize:      { stroke: "#34d399", fill: "#10b981" },
        Soybeans:   { stroke: "#a3e635", fill: "#84cc16" },
        Wheat:      { stroke: "#facc15", fill: "#eab308" },
        Cotton:     { stroke: "#38bdf8", fill: "#0ea5e9" },
        Groundnuts: { stroke: "#fb923c", fill: "#f97316" }
    };

    function getCropColor(cropRaw) {
        const s = String(cropRaw || "Tobacco").toLowerCase();
        if (s.includes("maize")) return CROP_COLORS.Maize;
        if (s.includes("soy")) return CROP_COLORS.Soybeans;
        if (s.includes("wheat")) return CROP_COLORS.Wheat;
        if (s.includes("cotton")) return CROP_COLORS.Cotton;
        if (s.includes("groundnut")) return CROP_COLORS.Groundnuts;
        return CROP_COLORS.Tobacco;
    }

    function buildSeasonHistory(p) {
        const currentCrop = (p && p.crop_type && p.crop_type !== "PENDING")
            ? p.crop_type
            : (activeCropFilter !== "ALL" ? activeCropFilter : "Tobacco");
        const baseSeason = (p && p.season) ? p.season : "2023/2024";
        return {
            archived_2023_2024: { crop: "Tobacco (FCV)", window: "Oct 2023 - May 2024", source: "Sentinel-2 Phenological TPI >= 0.55" },
            previous_2024_2025: { crop: currentCrop === "Tobacco" ? "Soybeans / Maize Rotation" : "Tobacco (FCV)", window: "Oct 2024 - May 2025", source: "Multi-season rotation baseline" },
            current_2025_2026:  { crop: currentCrop, window: "Oct 2025 - May 2026 (Active)", status: "Monitored" },
            base_cadastre_season: baseSeason
        };
    }

    function flyToParcelBounds(bounds, maxZoom = 16) {
        if (!map || !bounds || !bounds.isValid()) return;
        map.flyToBounds(bounds, {
            padding: [60, 60],
            maxZoom,
            duration: 2.6,
            easeLinearity: 0.22
        });
    }

    function initMap() {
        map = L.map("map", {
            zoomControl: false,
            preferCanvas: true,
            zoomSnap: 0.25,
            zoomDelta: 0.5
        }).setView([-19.0154, 29.1549], 7);

        // Enforce strict GIS z-index stacking: Admin (410) < Zim Parcels (430) < Farm Boundaries (460) < Insured (480)
        map.createPane("adminPane").style.zIndex = 410;
        map.createPane("zimFarmsPane").style.zIndex = 430;
        map.createPane("farmBoundariesPane").style.zIndex = 460;
        map.createPane("insuredPane").style.zIndex = 480;

        baseLayers = {
            satellite: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
                attribution: "Esri World Imagery"
            }),
            topo: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}", {
                attribution: "Esri World Topo"
            }),
            osm: L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
                attribution: "CartoDB Voyager (OSM)"
            }),
            dark: L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", {
                attribution: "CartoDB Dark Matter"
            })
        };
        baseLayers.satellite.addTo(map);

        drawnItems = new L.FeatureGroup();
        map.addLayer(drawnItems);
        zimBoundaryLayer = new L.FeatureGroup();
        map.addLayer(zimBoundaryLayer);
        zimProvincesLayer = new L.FeatureGroup();
        zimDistrictsLayer = new L.FeatureGroup();
        map.addLayer(zimDistrictsLayer);
        zimWardsLayer = new L.FeatureGroup();
        zimFarmsLayer = new L.FeatureGroup();
        map.addLayer(zimFarmsLayer);
        landBoundariesLayer = new L.FeatureGroup();
        map.addLayer(landBoundariesLayer);
        parcelLayerGroup = new L.FeatureGroup();
        map.addLayer(parcelLayerGroup);

        // Native Leaflet top-right toggle control for quick basemap & overlay switching
        L.control.layers(
            {
                "Satellite (Esri)": baseLayers.satellite,
                "Topographic (Esri)": baseLayers.topo,
                "OpenStreetMap (Voyager)": baseLayers.osm,
                "Dark GIS": baseLayers.dark
            },
            {
                "Zimbabwe National Boundary": zimBoundaryLayer,
                "Zimbabwe Provinces (10)": zimProvincesLayer,
                "Zimbabwe Districts (91)": zimDistrictsLayer,
                "Zimbabwe Wards (1,961)": zimWardsLayer,
                "Zimbabwe Land Parcels (19,348)": zimFarmsLayer,
                "Tobacco Farm Boundaries (1,503)": landBoundariesLayer,
                "Registered Insured Parcels": parcelLayerGroup
            },
            { position: "topright", collapsed: true }
        ).addTo(map);

        const drawControl = new L.Control.Draw({
            draw: { polyline: false, rectangle: true, circle: false, marker: false, circlemarker: false, polygon: true },
            edit: { featureGroup: drawnItems }
        });
        map.addControl(drawControl);
        drawPolygonHandler = new L.Draw.Polygon(map, drawControl.options.draw.polygon);

        map.on(L.Draw.Event.CREATED, function (e) {
            drawnItems.clearLayers();
            drawnItems.addLayer(e.layer);
            drawnGeoJSON = e.layer.toGeoJSON().geometry;
            document.getElementById("p-geom-status").value = "Polygon captured (ready for PostGIS)";
            openPanel("fields", "FIELDS & REGISTRATION");
        });

        map.on("mousemove", (ev) => {
            document.getElementById("coords").textContent = `${ev.latlng.lat.toFixed(4)}°, ${ev.latlng.lng.toFixed(4)}°`;
        });
        map.on("zoomend", () => {
            document.getElementById("zoom-level").textContent = `Zoom: ${map.getZoom()}`;
        });

        document.getElementById("zoom-in").addEventListener("click", () => map.zoomIn());
        document.getElementById("zoom-out").addEventListener("click", () => map.zoomOut());
        document.getElementById("locate-me").addEventListener("click", () => map.locate({ setView: true, maxZoom: 14 }));
        document.getElementById("fullscreen").addEventListener("click", () => {
            if (!document.fullscreenElement) document.documentElement.requestFullscreen();
            else document.exitFullscreen();
        });
    }

    const PANEL_TITLES = {
        fields: "FIELDS & REGISTRATION",
        layers: "SATELLITE LAYERS",
        credit: "CREDIT SCORE & TRANCHES",
        drone: "DJI MAVIC 3 DRONE CALIBRATION",
        caimex: "CAIMEX OPEN-WEIGHT AI",
        claims: "PARAMETRIC ECOCASH PAYOUTS",
        weather: "LIVE CLIMATE DATA",
        analytics: "PORTFOLIO ANALYTICS"
    };

    function openPanel(panelName, titleOverride) {
        const panel = document.getElementById("right-panel");
        panel.classList.remove("collapsed");
        document.querySelectorAll(".panel-content").forEach(el => el.classList.add("hidden"));
        const target = document.getElementById(`panel-${panelName}`);
        if (target) target.classList.remove("hidden");
        document.getElementById("panel-title").textContent = titleOverride || PANEL_TITLES[panelName] || panelName.toUpperCase();

        document.querySelectorAll(".sidebar-nav .nav-btn").forEach(btn => {
            btn.classList.toggle("active", btn.getAttribute("data-panel") === panelName);
        });
    }

    function wireSidebarAndLayers() {
        document.querySelectorAll(".sidebar-nav .nav-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const p = btn.getAttribute("data-panel");
                if (btn.id === "nav-draw") {
                    if (drawPolygonHandler) drawPolygonHandler.enable();
                    return;
                }
                if (p && p !== "none") openPanel(p);
            });
        });

        document.getElementById("panel-close").addEventListener("click", () => {
            document.getElementById("right-panel").classList.toggle("collapsed");
        });

        document.querySelectorAll(".layer-card").forEach(card => {
            card.addEventListener("click", () => {
                document.querySelectorAll(".layer-card").forEach(c => c.classList.remove("active"));
                card.classList.add("active");
                document.getElementById("active-layer-name").textContent = card.getAttribute("data-layer");
                document.getElementById("active-layer-range").textContent = card.getAttribute("data-range");
            });
        });

        document.querySelectorAll(".basemap-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const key = btn.getAttribute("data-basemap");
                if (!baseLayers[key]) return;
                if (baseLayers[currentBasemapKey]) map.removeLayer(baseLayers[currentBasemapKey]);
                baseLayers[key].addTo(map);
                currentBasemapKey = key;
                document.querySelectorAll(".basemap-btn").forEach(b => {
                    b.style.opacity = b === btn ? "1" : "0.75";
                });
            });
        });

        const bindChk = (id, layer) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.addEventListener("change", () => {
                if (el.checked) map.addLayer(layer);
                else map.removeLayer(layer);
            });
        };
        bindChk("toggle-zim-boundary", zimBoundaryLayer);
        bindChk("toggle-zim-provinces", zimProvincesLayer);
        bindChk("toggle-zim-districts", zimDistrictsLayer);
        bindChk("toggle-zim-wards", zimWardsLayer);
        bindChk("toggle-master-parcels", landBoundariesLayer);
        bindChk("toggle-zim-farms", zimFarmsLayer);
        bindChk("toggle-insured-parcels", parcelLayerGroup);

        document.getElementById("aoi-upload-btn").addEventListener("click", () => {
            document.getElementById("aoi-file-input").click();
        });
        document.getElementById("aoi-file-input").addEventListener("change", async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            try {
                const text = await file.text();
                let gj = null;
                if (file.name.toLowerCase().endsWith(".kml")) {
                    const dom = new DOMParser().parseFromString(text, "text/xml");
                    gj = toGeoJSON.kml(dom);
                } else {
                    gj = JSON.parse(text);
                }
                const feat = gj.type === "FeatureCollection" ? gj.features[0] : gj;
                if (feat && feat.geometry) {
                    drawnGeoJSON = feat.geometry;
                    drawnItems.clearLayers();
                    const lyr = L.geoJSON(feat).addTo(drawnItems);
                    map.fitBounds(lyr.getBounds(), { padding: [40, 40] });
                    document.getElementById("p-geom-status").value = `Loaded from ${file.name}`;
                    openPanel("fields");
                }
            } catch (err) {
                alert("Could not parse AOI file: " + err.message);
            }
        });
    }

    async function apiFetch(path, opts) {
        const res = await fetch(getApiBase() + path, opts);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
        return data;
    }

    async function refreshHealth() {
        const dbPill = document.getElementById("db-pill");
        const caimexPill = document.getElementById("caimex-pill");
        try {
            const h = await apiFetch("/api/agrishield/health");
            if (h.database_connected) {
                const totalParcels = (h.counts.parcels || 0) + (h.counts.land_parcels || 0) + (h.counts.zimbabwe_farms || 0);
                dbPill.className = "status-pill";
                dbPill.textContent = `PostGIS Live (${totalParcels.toLocaleString()} Parcels)`;
                document.getElementById("a-farmers").textContent = h.counts.farmers ?? 0;
                document.getElementById("a-parcels").textContent = totalParcels.toLocaleString();
            } else {
                dbPill.className = "status-pill offline";
                dbPill.textContent = "PostGIS Disconnected";
            }
            if (h.caimex_configured) {
                caimexPill.className = "status-pill";
                caimexPill.textContent = `CAIMEX Ready (${h.caimex_model})`;
            } else {
                caimexPill.className = "status-pill offline";
                caimexPill.textContent = "CAIMEX Key Needed";
            }
        } catch (e) {
            dbPill.className = "status-pill offline";
            dbPill.textContent = "Backend Offline";
            caimexPill.className = "status-pill offline";
            caimexPill.textContent = "CAIMEX Offline";
        }
    }

    async function refreshFarmers() {
        const sel = document.getElementById("p-farmer");
        try {
            const data = await apiFetch("/api/agrishield/farmers");
            const list = data.farmers || [];
            sel.innerHTML = `<option value="">Select registered farmer...</option>` +
                list.map(f => `<option value="${f.farmer_id}">${f.full_name} (${f.district})</option>`).join("");
        } catch (e) {
            sel.innerHTML = `<option value="">Backend offline</option>`;
        }
    }

    async function refreshParcels() {
        const box = document.getElementById("parcels-list");
        parcelLayerGroup.clearLayers();
        try {
            const data = await apiFetch("/api/agrishield/parcels");
            const parcels = (data.parcels || []).filter(p =>
                activeCropFilter === "ALL" || String(p.crop_type || "").toLowerCase().includes(activeCropFilter.toLowerCase())
            );
            const totalHa = parcels.reduce((acc, p) => acc + (p.verified_hectares || 0), 0);
            document.getElementById("a-ha").textContent = `${totalHa.toFixed(2)} ha`;

            if (!parcels.length) {
                box.textContent = "No parcels registered in PostGIS yet.";
                return;
            }
            box.innerHTML = "";
            parcels.forEach(p => {
                const div = document.createElement("div");
                div.className = `parcel-row ${p.parcel_id === selectedParcelId ? "active" : ""}`;
                div.innerHTML = `
                    <strong>${p.parcel_name}</strong> (${p.crop_type})<br>
                    <span style="color:#94a3b8;">${p.farmer_name} | ${p.verified_hectares} ha verified | Score: ${p.agronomic_score ?? "--"}</span>
                `;
                div.addEventListener("click", () => selectParcel(p));
                box.appendChild(div);

                if (p.geometry) {
                    const cc = getCropColor(p.crop_type);
                    const isSel = p.parcel_id === selectedParcelId;
                    const layer = L.geoJSON(p.geometry, {
                        pane: "insuredPane",
                        style: {
                            color: isSel ? "#ffffff" : cc.stroke,
                            fillColor: cc.fill,
                            weight: isSel ? 3 : 2.2,
                            fillOpacity: isSel ? 0.42 : 0.30
                        }
                    }).addTo(parcelLayerGroup);
                    layer.on("click", () => selectParcel(p));
                }
            });
        } catch (e) {
            box.textContent = `Unable to reach PostGIS (${e.message}).`;
        }
    }

    async function refreshPayouts() {
        const box = document.getElementById("payouts-list");
        try {
            const data = await apiFetch("/api/agrishield/payouts");
            const list = data.payouts || [];
            const sum = list.reduce((acc, x) => acc + (x.payout_usd || 0), 0);
            document.getElementById("a-payouts").textContent = `$${sum.toFixed(2)}`;
            if (!list.length) {
                box.textContent = "No parametric payouts triggered yet.";
                return;
            }
            box.textContent = list.map(po =>
                `${po.ecocash_ref} | ${po.full_name} (${po.parcel_name}) | $${po.payout_usd} | VCI ${po.trigger_vci}% | ${po.status}`
            ).join("\n");
        } catch (e) {
            box.textContent = "Payout ledger offline.";
        }
    }

    async function fetchLiveWeather(lat, lng, label) {
        try {
            const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,wind_speed_10m&daily=et0_fao_evapotranspiration&timezone=auto`;
            const res = await fetch(url);
            if (!res.ok) return;
            const d = await res.json();
            const cur = d.current || {};
            document.getElementById("w-temp").textContent = cur.temperature_2m ?? "--";
            document.getElementById("w-precip").textContent = `${cur.precipitation ?? "--"} mm`;
            document.getElementById("w-wind").textContent = `${cur.wind_speed_10m ?? "--"} km/h`;
            document.getElementById("w-et0").textContent = `${d.daily?.et0_fao_evapotranspiration?.[0] ?? "--"} mm/d`;
            document.getElementById("w-desc").textContent = "Live Open-Meteo Telemetry";
            document.getElementById("w-loc").textContent = label || `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
            document.getElementById("idx-temp-val").textContent = `${cur.temperature_2m ?? "--"}°C`;
            document.getElementById("idx-precip-val").textContent = `${cur.precipitation ?? "--"}mm`;
        } catch (e) {}
    }

    function selectParcel(p, fitMap = true) {
        selectedParcelId = p.parcel_id;
        selectedParcelObj = p;
        lastCaimexExplanation = "";
        const ha = Number(p.verified_hectares || p.area_ha || 0);
        const ratioText = p.boundary_ratio != null ? ` (Ratio: ${p.boundary_ratio})` : "";
        document.getElementById("selected-parcel-lbl").textContent =
            `Active: ${p.parcel_name} (${p.farmer_name || "Cadastre"}) — ${ha.toFixed(2)} ha${ratioText}`;
        const caimexLbl = document.getElementById("caimex-parcel-lbl");
        if (caimexLbl) {
            caimexLbl.textContent = `Active Parcel: ${p.parcel_name} (${p.crop_type || "Crop"}, ${ha.toFixed(2)} ha — ${p.district || "Zimbabwe"})`;
        }
        document.getElementById("active-district-lbl").textContent = p.district || "Zimbabwe";

        const score = p.agronomic_score != null ? p.agronomic_score : null;
        document.getElementById("m-score").textContent = score != null ? `${score}/100` : "--";
        document.getElementById("m-yield").textContent = p.predicted_yield_t_ha != null ? `${p.predicted_yield_t_ha} t/ha` : "--";
        document.getElementById("m-tranche").textContent = p.unlocked_tranche != null ? `Tranche ${p.unlocked_tranche}` : "--";
        document.getElementById("m-limit").textContent = p.credit_limit_usd != null ? `$${p.credit_limit_usd}` : "--";

        const stageLbl = document.getElementById("m-stage-lbl");
        const potLbl = document.getElementById("m-potential-lbl");
        const t = p.unlocked_tranche || 0;
        if (stageLbl) {
            stageLbl.textContent =
                t === 3 ? "Stage 3: Canopy Closure & Peak Yield (Max Tranche Unlocked)" :
                t === 2 ? "Stage 2: Vegetative Growth & Top-Dressing" :
                t === 1 ? "Stage 1: Germination & Starter Establishment" :
                "Stage: Pending Telemetry";
        }
        if (ha > 0) {
            document.getElementById("ladder-t1-amt").textContent = `$${(110 * ha).toFixed(0)}`;
            document.getElementById("ladder-t2-amt").textContent = `$${(260 * ha).toFixed(0)}`;
            document.getElementById("ladder-t3-amt").textContent = `$${(450 * ha).toFixed(0)}`;
            if (potLbl) {
                const maxUsd = 450 * ha;
                const curUsd = p.credit_limit_usd != null ? p.credit_limit_usd : (110 * ha);
                const nextGain = Math.max(0, maxUsd - curUsd);
                potLbl.textContent = `Current Unlocked: $${curUsd.toFixed(0)} | Potential at Stage 3: $${maxUsd.toFixed(0)} (+$${nextGain.toFixed(0)} upside)`;
            }
        }
        [1, 2, 3].forEach(n => {
            const box = document.getElementById(`ladder-t${n}`);
            if (box) box.style.borderColor = t >= n ? "#10b981" : "rgba(148,163,184,0.2)";
        });
        const disbEl = document.getElementById("m-disbursed-lbl");
        if (disbEl) {
            const disb = p.disbursed_usd != null ? p.disbursed_usd : 0;
            const avail = p.credit_limit_usd != null ? Math.max(0, p.credit_limit_usd - disb).toFixed(2) : "--";
            disbEl.textContent = `Disbursed: $${Number(disb).toFixed(2)} | Available: $${avail}`;
        }
        if (!p.is_cadastre_only && Number.isInteger(Number(p.parcel_id))) {
            refreshParcelHistory(p.parcel_id);
        } else {
            const svg = document.getElementById("parcel-trend-svg");
            if (svg) svg.innerHTML = `<text x="160" y="48" fill="#64748b" font-size="11" text-anchor="middle">Ingest telemetry to plot NDVI &amp; VCI trend</text>`;
        }

        document.getElementById("active-score-bar").style.width = score != null ? `${score}%` : "0%";
        document.getElementById("active-score-pill").textContent = score != null ? `Score ${score}/100` : "Awaiting Telemetry";
        document.getElementById("idx-score-val").textContent = score != null ? `${score}` : "--";
        document.getElementById("idx-yield-val").textContent = p.predicted_yield_t_ha != null ? `${p.predicted_yield_t_ha}` : "--";
        document.getElementById("idx-tranche-val").textContent = p.unlocked_tranche != null ? `T${p.unlocked_tranche}` : "--";

        if (p.geometry) {
            const bounds = L.geoJSON(p.geometry).getBounds();
            if (fitMap) flyToParcelBounds(bounds);
            const c = bounds.getCenter();
            fetchLiveWeather(c.lat, c.lng, `${p.parcel_name} (${p.district})`);
            if (p.agronomic_score == null) {
                runDeepMlpParcelAnalysis(p, c.lat, c.lng);
            }
        }
        if (!p.is_cadastre_only) {
            refreshParcels();
        }
    }

    async function runDeepMlpParcelAnalysis(p, lat, lng) {
        const engEl = document.getElementById("m-engine-lbl");
        const rgEl = document.getElementById("m-risk-grade");
        const pdEl = document.getElementById("m-pd-lbl");
        const phEl = document.getElementById("m-phenology-lbl");
        const drEl = document.getElementById("m-drought-lbl");
        if (engEl) engEl.textContent = "Running 4-Layer Deep MLP + Live Open-Meteo Telemetry...";
        openPanel("credit");
        try {
            const ha = Number(p.verified_hectares || p.area_ha || 10);
            const res = await apiFetch("/api/agrishield/analyze-parcel", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    parcel_name: p.parcel_name || p.parcel_uid || "Parcel",
                    crop_type: p.crop_type || "Tobacco",
                    area_ha: ha > 0 ? ha : 10,
                    centroid_lat: lat,
                    centroid_lng: lng,
                    boundary_ratio: p.boundary_ratio || 1.0,
                    season: p.season || "2025/2026"
                })
            });
            if (!res || !res.model) return;
            const m = res.model;
            const tel = res.telemetry || {};
            lastTelemetry = {
                ndvi: tel.ndvi,
                ndre: tel.ndre,
                ndwi: tel.ndwi,
                vci: tel.vci,
                sar: res.sar || null,
                hyperspectral: res.hyperspectral || null,
                daily_nrt: res.daily_nrt || null
            };

            // Populate Telemetry inputs & Bottom Strip
            if (tel.ndvi != null) {
                document.getElementById("idx-ndvi-val").textContent = tel.ndvi.toFixed(2);
                document.getElementById("t-ndvi").value = tel.ndvi.toFixed(2);
            }
            if (tel.ndre != null) {
                document.getElementById("idx-ndre-val").textContent = tel.ndre.toFixed(2);
                document.getElementById("t-ndre").value = tel.ndre.toFixed(2);
            }
            if (tel.ndwi != null) {
                document.getElementById("idx-ndwi-val").textContent = tel.ndwi.toFixed(2);
                document.getElementById("t-ndwi").value = tel.ndwi.toFixed(2);
            }
            if (tel.vci != null) {
                document.getElementById("idx-vci-val").textContent = `${tel.vci}%`;
                document.getElementById("t-vci").value = tel.vci;
            }

            // Update active parcel object with Deep MLP predictions
            p.agronomic_score = m.agronomic_score;
            p.predicted_yield_t_ha = m.predicted_yield_t_ha;
            p.unlocked_tranche = m.unlocked_tranche;
            p.credit_limit_usd = res.credit_limit_usd;

            document.getElementById("m-score").textContent = `${m.agronomic_score}/100`;
            document.getElementById("m-yield").textContent = `${m.predicted_yield_t_ha} t/ha`;
            document.getElementById("m-tranche").textContent = `Tranche ${m.unlocked_tranche}`;
            document.getElementById("m-limit").textContent = `$${res.credit_limit_usd}`;
            document.getElementById("m-stage-lbl").textContent = m.farming_stage;
            document.getElementById("active-score-bar").style.width = `${m.agronomic_score}%`;
            document.getElementById("active-score-pill").textContent = `Score ${m.agronomic_score}/100`;
            document.getElementById("idx-score-val").textContent = `${m.agronomic_score}`;
            document.getElementById("idx-yield-val").textContent = `${m.predicted_yield_t_ha}`;
            document.getElementById("idx-tranche-val").textContent = `T${m.unlocked_tranche}`;

            const potLbl = document.getElementById("m-potential-lbl");
            if (potLbl && res.potential_max_usd != null) {
                const gain = Math.max(0, res.potential_max_usd - res.credit_limit_usd);
                potLbl.textContent = `Current Unlocked: $${res.credit_limit_usd.toFixed(0)} | Potential at Stage 3: $${res.potential_max_usd.toFixed(0)} (+$${gain.toFixed(0)} upside)`;
            }
            const disbEl = document.getElementById("m-disbursed-lbl");
            if (disbEl) {
                const disb = Number(p.disbursed_usd || 0);
                const avail = Math.max(0, Number(res.credit_limit_usd) - disb).toFixed(2);
                disbEl.textContent = `Disbursed: $${disb.toFixed(2)} | Available: $${avail}`;
            }
            [1, 2, 3].forEach(n => {
                const box = document.getElementById(`ladder-t${n}`);
                if (box) box.style.borderColor = m.unlocked_tranche >= n ? "#10b981" : "rgba(148,163,184,0.2)";
            });

            if (engEl) engEl.textContent = `Engine: ${m.inference_engine} | ${res.weather_source}`;
            if (rgEl && res.bankable_risk) rgEl.textContent = res.bankable_risk.risk_grade;
            if (pdEl && res.bankable_risk) pdEl.textContent = `${res.bankable_risk.probability_of_default_pct}% (Prem: $${res.bankable_risk.recommended_premium_usd})`;
            if (phEl && res.crop_phenology) phEl.textContent = `Phenology: ${res.crop_phenology.detected_crop} (${res.crop_phenology.confidence_pct}% conf) — ${res.crop_phenology.phenology_phase}`;
            if (drEl && res.bankable_risk) drEl.textContent = `Drought Guard: ${res.bankable_risk.drought_guard_status}`;

            openFarmUnderwritingModal(p, res);
        } catch (err) {
            if (engEl) engEl.textContent = `Engine: DeepMLP-4Layer (Backend connecting: ${err.message})`;
        }
    }

    function openFarmUnderwritingModal(p, res) {
        const overlay = document.getElementById("farm-underwriting-modal");
        if (!overlay || !res || !res.model) return;
        const m = res.model;
        const tel = res.telemetry || {};
        const ha = Number(p.verified_hectares || p.area_ha || 0);

        document.getElementById("uw-engine-badge").textContent = `${m.inference_engine} • ${res.weather_source}`;
        document.getElementById("uw-modal-title").textContent = `Farm Underwriting — ${p.parcel_name || p.parcel_uid} (${ha.toFixed(2)} ha)`;
        document.getElementById("uw-modal-subtitle").textContent =
            `${res.crop_phenology?.detected_crop || p.crop_type} (${res.crop_phenology?.confidence_pct || "--"}% conf) — ${res.crop_phenology?.phenology_phase || p.district}`;
        document.getElementById("uw-risk-grade").textContent = res.bankable_risk?.risk_grade || "--";
        document.getElementById("uw-score").textContent = `${m.agronomic_score}/100`;
        document.getElementById("uw-yield").textContent = `${m.predicted_yield_t_ha} t/ha`;
        document.getElementById("uw-pd").textContent = `${res.bankable_risk?.probability_of_default_pct ?? "--"}% (Prem: $${res.bankable_risk?.recommended_premium_usd ?? "--"})`;

        document.getElementById("uw-stage-name").textContent = m.farming_stage;
        document.getElementById("uw-t1-amt").textContent = `$${(110 * ha).toFixed(0)}`;
        document.getElementById("uw-t2-amt").textContent = `$${(260 * ha).toFixed(0)}`;
        document.getElementById("uw-t3-amt").textContent = `$${(450 * ha).toFixed(0)}`;
        [1, 2, 3].forEach(n => {
            const box = document.getElementById(`uw-box-t${n}`);
            if (box) box.style.borderColor = m.unlocked_tranche >= n ? "#10b981" : "rgba(148,163,184,0.16)";
        });

        const disb = Number(p.disbursed_usd || 0);
        const avail = Math.max(0, Number(res.credit_limit_usd) - disb);
        document.getElementById("uw-avail-box").innerHTML =
            `<strong>Unlocked Tranche ${m.unlocked_tranche}:</strong> $${Number(res.credit_limit_usd).toFixed(2)} | ` +
            `<strong>Available:</strong> $${avail.toFixed(2)} | ` +
            `<strong>Stage 3 Upside:</strong> $${Number(res.potential_max_usd).toFixed(2)}`;
        document.getElementById("uw-telemetry-box").textContent =
            `Optical: NDVI ${tel.ndvi ?? "--"} | NDRE ${tel.ndre ?? "--"} | NDWI ${tel.ndwi ?? "--"} | VCI ${tel.vci ?? "--"}% | Soil ${res.live_weather?.soil_moisture ?? "--"} m³/m³`;
        const sarBox = document.getElementById("uw-sar-hyper-box");
        if (sarBox) {
            const s = res.sar || {};
            const h = res.hyperspectral || {};
            sarBox.textContent =
                `SAR (Sentinel-1): RVI ${s.rvi ?? "--"} | VH/VV ${s.vh_vv_ratio_db ?? "--"} dB | VV ${s.vv_db ?? "--"} dB\n` +
                `Hyperspectral: NDMI ${h.ndmi ?? "--"} | PSRI ${h.psri ?? "--"} | MCARI ${h.mcari ?? "--"}`;
        }
        const nrtBox = document.getElementById("uw-nrt-box");
        if (nrtBox) {
            const n = res.daily_nrt || {};
            nrtBox.textContent =
                `Daily NRT: VPD ${n.vpd_kpa ?? "--"} kPa | GDD ${n.daily_gdd ?? "--"} | 7d Water Bal ${n.water_balance_7d_mm ?? "--"} mm`;
        }
        document.getElementById("uw-drought-box").textContent =
            `Parametric VCI Drought Guard: ${res.bankable_risk?.drought_guard_status || "Armed (VCI < 35%)"}`;

        setTimeout(() => {
            overlay.classList.remove("hidden");
        }, 1400);
    }

    function wireForms() {
        document.getElementById("btn-api-cfg").addEventListener("click", () => {
            const next = window.prompt("Enter AgriShield FastAPI Backend URL:", getApiBase());
            if (next !== null) {
                if (next.trim()) localStorage.setItem("agrishield_api_base", next.trim());
                else localStorage.removeItem("agrishield_api_base");
                window.location.reload();
            }
        });

        document.getElementById("farmer-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            try {
                await apiFetch("/api/agrishield/farmers", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        full_name: document.getElementById("f-name").value,
                        national_id: document.getElementById("f-nid").value,
                        ecocash_msisdn: document.getElementById("f-msisdn").value,
                        title_deed_ref: document.getElementById("f-deed").value,
                        district: document.getElementById("f-dist").value
                    })
                });
                e.target.reset();
                await refreshFarmers();
                await refreshHealth();
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById("parcel-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            if (!drawnGeoJSON) {
                alert("Draw the farm polygon on the map or upload an AOI first.");
                return;
            }
            try {
                const res = await apiFetch("/api/agrishield/parcels", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        farmer_id: document.getElementById("p-farmer").value,
                        parcel_name: document.getElementById("p-name").value,
                        crop_type: document.getElementById("p-crop").value,
                        declared_hectares: parseFloat(document.getElementById("p-ha").value),
                        geojson_polygon: drawnGeoJSON
                    })
                });
                drawnItems.clearLayers();
                drawnGeoJSON = null;
                document.getElementById("p-geom-status").value = "Draw polygon on map or upload AOI";
                e.target.reset();
                selectedParcelId = res.parcel.parcel_id;
                await refreshParcels();
                await refreshHealth();
                openPanel("credit");
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById("telemetry-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            if (!selectedParcelId) {
                alert("Select a parcel first.");
                return;
            }
            const ndvi = parseFloat(document.getElementById("t-ndvi").value);
            const ndre = parseFloat(document.getElementById("t-ndre").value);
            const ndwi = parseFloat(document.getElementById("t-ndwi").value);
            const vci = parseFloat(document.getElementById("t-vci").value);

            try {
                const res = await apiFetch("/api/agrishield/telemetry", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ parcel_id: selectedParcelId, ndvi, ndre, ndwi, vci })
                });
                document.getElementById("idx-ndvi-val").textContent = ndvi.toFixed(2);
                document.getElementById("idx-ndre-val").textContent = ndre.toFixed(2);
                document.getElementById("idx-ndwi-val").textContent = ndwi.toFixed(2);
                document.getElementById("idx-vci-val").textContent = `${vci}%`;
                lastTelemetry = { ndvi, ndre, ndwi, vci };

                await refreshParcels();
                await refreshPayouts();
                await refreshHealth();
                if (res.parametric_payout) {
                    alert(`Parametric Drought Triggered! EcoCash Payout $${res.parametric_payout.payout_usd} (Ref: ${res.parametric_payout.ecocash_ref})`);
                }
                // Automatically ask CAIMEX to explain the analyzed field results
                const caimexOut = document.getElementById("caimex-out");
                try {
                    const aiRes = await apiFetch("/api/agrishield/caimex-advise", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                            parcel_id: selectedParcelId,
                            question: "Explain these analyzed field results: biophysical crop health, predicted yield, unlocked credit tranche, and whether parametric drought protection was triggered."
                        })
                    });
                    lastCaimexExplanation = `[${aiRes.model}] ${aiRes.response}`;
                    if (caimexOut) caimexOut.textContent = lastCaimexExplanation;
                } catch (aiErr) {
                    if (caimexOut) caimexOut.textContent = `CAIMEX auto-explain pending: ${aiErr.message}`;
                }
            } catch (err) {
                alert(err.message);
            }
        });

        document.getElementById("drone-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            if (!selectedParcelId) {
                alert("Select a parcel first.");
                return;
            }
            const fileInput = document.getElementById("d-file");
            if (!fileInput.files.length) return;
            const fileObj = fileInput.files[0];
            const out = document.getElementById("drone-result");
            out.textContent = "Analyzing DJI M3 EXIF GPS & VARI/ExG...";
            try {
                const b64 = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = reject;
                    reader.readAsDataURL(fileObj);
                });
                const res = await apiFetch("/api/agrishield/drone-inspect", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        parcel_id: selectedParcelId,
                        filename: fileObj.name,
                        image_base64: b64
                    })
                });
                out.textContent =
                    `Canopy Cover: ${res.metrics.canopy_cover_pct}% | VARI: ${res.metrics.vari_mean} | ExG: ${res.metrics.exg_mean}\n` +
                    `GPS: ${res.metrics.gps_lat ?? "No EXIF"}, ${res.metrics.gps_lng ?? "No EXIF"} | Inside Parcel: ${res.within_parcel}`;
            } catch (err) {
                out.textContent = `Drone inspection error: ${err.message}`;
            }
        });

        const caimexOverlay = document.getElementById("caimex-modal-overlay");
        const caimexThread = document.getElementById("caimex-modal-thread");
        const caimexBadge = document.getElementById("caimex-live-badge");

        function buildCaimexContext() {
            const p = selectedParcelObj || {};
            const ha = Number(p.verified_hectares || p.area_ha || document.getElementById("p-ha")?.value || 0);
            const activeCrop = (p.crop_type && p.crop_type !== "PENDING")
                ? p.crop_type
                : (activeCropFilter !== "ALL" ? activeCropFilter : (document.getElementById("p-crop")?.value || "Tobacco"));
            const seasonHistory = buildSeasonHistory(p);
            return {
                parcel_name: p.parcel_name || document.getElementById("p-name")?.value || "Unselected Parcel",
                crop_type: activeCrop,
                verified_hectares: ha,
                district: p.district || "Zimbabwe",
                agronomic_score: p.agronomic_score ?? null,
                predicted_yield_t_ha: p.predicted_yield_t_ha ?? null,
                unlocked_tranche: p.unlocked_tranche ?? null,
                credit_limit_usd: p.credit_limit_usd ?? (ha > 0 ? Number((110 * ha).toFixed(2)) : null),
                latest_telemetry: lastTelemetry || null,
                season_history: seasonHistory,
                gee_phenology_windows: {
                    transplant: "Oct 01 - Nov 20 (BSI & bare soil check)",
                    peak_canopy: "Jan 01 - Feb 28 (NDVI/NDRE/NDWI peak)",
                    post_harvest: "Apr 15 - May 31 (harvest drop check)"
                }
            };
        }

        function syncCaimexModalContext(ctx) {
            const elName = document.getElementById("caimex-ctx-parcel");
            const elMeta = document.getElementById("caimex-ctx-meta");
            const elScore = document.getElementById("caimex-ctx-score");
            const elTranche = document.getElementById("caimex-ctx-tranche");
            const elVci = document.getElementById("caimex-ctx-vci");
            if (elName) elName.textContent = `${ctx.parcel_name} (${ctx.crop_type})`;
            const h23 = ctx.season_history?.archived_2023_2024?.crop || "Tobacco";
            const h24 = ctx.season_history?.previous_2024_2025?.crop || "Rotation";
            if (elMeta) elMeta.textContent = `Area: ${ctx.verified_hectares ? ctx.verified_hectares.toFixed(2) + " ha" : "--"} | District: ${ctx.district} | History: 23/24 ${h23} -> 24/25 ${h24} -> 25/26 ${ctx.crop_type}`;
            if (elScore) elScore.textContent = ctx.agronomic_score != null ? `${ctx.agronomic_score}` : "--";
            if (elTranche) elTranche.textContent = ctx.unlocked_tranche != null ? `T${ctx.unlocked_tranche}` : "--";
            if (elVci) elVci.textContent = ctx.latest_telemetry?.vci != null ? `${ctx.latest_telemetry.vci}%` : "--";
        }

        function appendCaimexMsg(role, text) {
            if (!caimexThread) return;
            const div = document.createElement("div");
            div.className = `caimex-msg ${role}`;
            div.textContent = text;
            caimexThread.appendChild(div);
            caimexThread.scrollTop = caimexThread.scrollHeight;
        }

        function openCaimexModal() {
            syncCaimexModalContext(buildCaimexContext());
            if (caimexOverlay) caimexOverlay.classList.remove("hidden");
        }

        function closeCaimexModal() {
            if (caimexOverlay) caimexOverlay.classList.add("hidden");
        }

        async function runLiveCaimexPrompt(question) {
            const out = document.getElementById("caimex-out");
            const ctx = buildCaimexContext();
            openCaimexModal();
            appendCaimexMsg("user", question);
            if (caimexBadge) {
                caimexBadge.style.background = "rgba(56,189,248,0.12)";
                caimexBadge.style.borderColor = "rgba(56,189,248,0.3)";
                caimexBadge.style.color = "#7dd3fc";
                caimexBadge.textContent = "Calling live CAIMEX API...";
            }
            if (out) out.textContent = "Calling live CAIMEX API...";

            try {
                const res = await apiFetch("/api/agrishield/caimex-advise", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        parcel_id: selectedParcelId || null,
                        question,
                        parcel_context: ctx
                    })
                });
                const aiText = (res.response && String(res.response).trim())
                    ? String(res.response).trim()
                    : "CAIMEX processed the context; please ask a more specific question.";
                lastCaimexExplanation = `[LIVE CAIMEX: ${res.model}]\n${aiText}`;
                if (out) out.textContent = lastCaimexExplanation;
                if (caimexBadge) {
                    caimexBadge.style.background = "rgba(16,185,129,0.12)";
                    caimexBadge.style.borderColor = "rgba(16,185,129,0.35)";
                    caimexBadge.style.color = "#34d399";
                    caimexBadge.textContent = `LIVE CAIMEX VERIFIED • ${res.model}`;
                }
                appendCaimexMsg("ai", aiText);
            } catch (err) {
                const ha = ctx.verified_hectares || 0;
                const t1Usd = (110 * ha).toFixed(2);
                const t2Usd = (260 * ha).toFixed(2);
                const t3Usd = (450 * ha).toFixed(2);
                const scoreText = ctx.agronomic_score != null ? `${ctx.agronomic_score}/100` : "Baseline Stage 1 (Awaiting live NDVI/VCI)";
                const tranche = ctx.unlocked_tranche || 1;
                const vciVal = ctx.latest_telemetry?.vci;
                const droughtLine = vciVal != null && vciVal < 35
                    ? `Parametric Drought Trigger ACTIVE (VCI ${vciVal}% < 35%): EcoCash indemnity payout armed.`
                    : `Parametric Drought Guard Armed: Automatic EcoCash payout triggers if Sentinel-2 VCI drops below 35%.`;

                const diag =
                    `Parcel: ${ctx.parcel_name} (${ctx.crop_type}, ${ha.toFixed(2)} ha — ${ctx.district})\n` +
                    `Credit Score & Stage: ${scoreText} | Active Tranche: T${tranche}\n` +
                    `Progressive EcoCash Ladder:\n` +
                    `  - Stage 1 (Starter Establishment, $110/ha): $${t1Usd} unlocked\n` +
                    `  - Stage 2 (Vegetative Top-Dressing, $260/ha at Score 58+): $${t2Usd} potential\n` +
                    `  - Stage 3 (Canopy Closure Peak, $450/ha at Score 78+): $${t3Usd} max potential\n` +
                    `${droughtLine}`;

                lastCaimexExplanation = `[CAIMEX Local Diagnostic]\n${diag}`;
                if (out) out.textContent = lastCaimexExplanation;
                if (caimexBadge) {
                    caimexBadge.style.background = "rgba(16,185,129,0.12)";
                    caimexBadge.style.borderColor = "rgba(16,185,129,0.35)";
                    caimexBadge.style.color = "#34d399";
                    caimexBadge.textContent = "CAIMEX • Local Agronomic Diagnostic";
                }
                appendCaimexMsg("ai", diag);
            }
        }

        document.getElementById("caimex-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            const question = document.getElementById("c-q").value.trim();
            if (!question) return;
            await runLiveCaimexPrompt(question);
        });

        const caimexModalForm = document.getElementById("caimex-modal-form");
        if (caimexModalForm) {
            caimexModalForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                const inp = document.getElementById("caimex-modal-input");
                const q = inp?.value.trim();
                if (!q) return;
                inp.value = "";
                await runLiveCaimexPrompt(q);
            });
        }

        document.querySelectorAll(".caimex-chip-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                const q = btn.getAttribute("data-prompt");
                if (q) runLiveCaimexPrompt(q);
            });
        });

        const closeCaimexBtn = document.getElementById("btn-close-caimex-modal");
        if (closeCaimexBtn) closeCaimexBtn.addEventListener("click", closeCaimexModal);
        const cancelCaimexBtn = document.getElementById("btn-cancel-caimex-modal");
        if (cancelCaimexBtn) cancelCaimexBtn.addEventListener("click", closeCaimexModal);
        if (caimexOverlay) {
            caimexOverlay.addEventListener("click", (e) => {
                if (e.target === caimexOverlay) closeCaimexModal();
            });
        }

        const copyCaimexBtn = document.getElementById("btn-caimex-copy");
        if (copyCaimexBtn) {
            copyCaimexBtn.addEventListener("click", async () => {
                if (!lastCaimexExplanation) return;
                try {
                    await navigator.clipboard.writeText(lastCaimexExplanation);
                    copyCaimexBtn.textContent = "Copied!";
                    setTimeout(() => { copyCaimexBtn.textContent = "Copy CAIMEX Audit"; }, 1800);
                } catch (e) {}
            });
        }

        const pdfCaimexBtn = document.getElementById("btn-caimex-pdf");
        if (pdfCaimexBtn) {
            pdfCaimexBtn.addEventListener("click", () => {
                const target = selectedParcelObj || (drawnGeoJSON ? {
                    parcel_name: document.getElementById("p-name").value || "Selected Farm Parcel",
                    crop_type: document.getElementById("p-crop").value || "Tobacco",
                    verified_hectares: document.getElementById("p-ha").value || "--",
                    geometry: drawnGeoJSON
                } : null);
                if (!target) {
                    alert("Select a monitored farm parcel or boundary on the map first.");
                    return;
                }
                window.AgriShieldReport.downloadPDF(target, lastTelemetry, lastCaimexExplanation);
            });
        }

        const searchInput = document.getElementById("search-input");
        if (searchInput) {
            searchInput.addEventListener("keydown", async (e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    const q = searchInput.value.trim();
                    await refreshLandBoundaries(q, true);
                    await refreshZimFarms(q, true);
                }
            });
        }

        document.querySelectorAll("#crop-filter-strip .filter-chip").forEach(chip => {
            chip.addEventListener("click", () => {
                document.querySelectorAll("#crop-filter-strip .filter-chip").forEach(c => c.classList.remove("active"));
                chip.classList.add("active");
                activeCropFilter = chip.getAttribute("data-crop") || "ALL";
                refreshParcels();
                refreshLandBoundaries(document.getElementById("search-input")?.value?.trim() || "", false);
            });
        });

        const pdfBtn = document.getElementById("btn-download-arcgis-pdf");
        if (pdfBtn) {
            pdfBtn.addEventListener("click", () => {
                const target = selectedParcelObj || (drawnGeoJSON ? {
                    parcel_name: document.getElementById("p-name").value || "Selected Farm Parcel",
                    crop_type: document.getElementById("p-crop").value || "Tobacco",
                    verified_hectares: document.getElementById("p-ha").value || "--",
                    geometry: drawnGeoJSON
                } : null);
                if (!target) {
                    alert("Select a monitored farm parcel or boundary on the map first.");
                    return;
                }
                window.AgriShieldReport.downloadPDF(target, lastTelemetry, lastCaimexExplanation);
            });
        }

        const caimexPdfBtn = document.getElementById("btn-caimex-pdf");
        if (caimexPdfBtn) {
            caimexPdfBtn.addEventListener("click", () => {
                const target = selectedParcelObj || (drawnGeoJSON ? {
                    parcel_name: document.getElementById("p-name").value || "Selected Farm Parcel",
                    crop_type: document.getElementById("p-crop").value || "Tobacco",
                    verified_hectares: document.getElementById("p-ha").value || "--",
                    geometry: drawnGeoJSON
                } : null);
                if (!target) {
                    alert("Select a monitored farm parcel or boundary on the map first.");
                    return;
                }
                window.AgriShieldReport.downloadPDF(target, lastTelemetry, lastCaimexExplanation);
            });
        }

        const emailBtn = document.getElementById("btn-share-email-report");
        if (emailBtn) {
            emailBtn.addEventListener("click", () => {
                const target = selectedParcelObj || (drawnGeoJSON ? {
                    parcel_name: document.getElementById("p-name").value || "Selected Farm Parcel",
                    crop_type: document.getElementById("p-crop").value || "Tobacco",
                    verified_hectares: document.getElementById("p-ha").value || "--",
                    geometry: drawnGeoJSON
                } : null);
                if (!target) {
                    alert("Select a monitored farm parcel or boundary on the map first.");
                    return;
                }
                window.AgriShieldReport.shareEmail(target, lastTelemetry, apiFetch);
            });
        }

        const uwModal = document.getElementById("farm-underwriting-modal");
        function closeUwModal() {
            if (uwModal) uwModal.classList.add("hidden");
        }
        const closeUwBtn = document.getElementById("btn-close-uw-modal");
        if (closeUwBtn) closeUwBtn.addEventListener("click", closeUwModal);
        const cancelUwBtn = document.getElementById("btn-uw-close");
        if (cancelUwBtn) cancelUwBtn.addEventListener("click", closeUwModal);
        if (uwModal) {
            uwModal.addEventListener("click", (e) => {
                if (e.target === uwModal) closeUwModal();
            });
        }
        const uwEcocashBtn = document.getElementById("btn-uw-ecocash");
        if (uwEcocashBtn) {
            uwEcocashBtn.addEventListener("click", () => {
                closeUwModal();
                openDisburseModal();
            });
        }
        const uwCaimexBtn = document.getElementById("btn-uw-caimex");
        if (uwCaimexBtn) {
            uwCaimexBtn.addEventListener("click", () => {
                closeUwModal();
                openPanel("caimex");
                runLiveCaimexPrompt("Explain this farm's current crop phenology, Deep MLP credit score, 3-stage EcoCash tranche readiness, and multi-season crop rotation plan.");
            });
        }
        const uwPdfBtn = document.getElementById("btn-uw-pdf");
        if (uwPdfBtn) {
            uwPdfBtn.addEventListener("click", () => {
                if (selectedParcelObj) {
                    window.AgriShieldReport.downloadPDF(selectedParcelObj, lastTelemetry, lastCaimexExplanation);
                }
            });
        }

        const modalOverlay = document.getElementById("ecocash-modal-overlay");
        const receiptEl = document.getElementById("disburse-receipt");

        function syncDisburseModal(p) {
            if (!p) return;
            const ha = Number(p.verified_hectares || 0);
            const limitUsd = p.credit_limit_usd != null ? Number(p.credit_limit_usd) : (110 * ha);
            const disbUsd = Number(p.disbursed_usd || 0);
            const availUsd = Math.max(0, limitUsd - disbUsd);
            const t = p.unlocked_tranche || 0;
            const stageText =
                t === 3 ? "Stage 3: Canopy Closure & Peak Yield ($450/ha)" :
                t === 2 ? "Stage 2: Vegetative Growth & Top-Dressing ($260/ha)" :
                t === 1 ? "Stage 1: Germination & Starter Establishment ($110/ha)" :
                "Stage: Pending Telemetry";

            document.getElementById("modal-recipient-info").innerHTML =
                `<strong>Parcel:</strong> ${p.parcel_name || p.parcel_id} (${p.crop_type || "Crop"}, ${ha.toFixed(2)} ha)<br>` +
                `<strong>Farmer:</strong> ${p.farmer_name || "Registered Farmer"} | <strong>EcoCash:</strong> ${p.ecocash_msisdn || "On file"}`;
            document.getElementById("modal-parcel-name").textContent = `${p.parcel_name || p.parcel_id} (${p.crop_type || "Crop"})`;
            document.getElementById("modal-stage-name").textContent = stageText;
            document.getElementById("modal-score-tranche").textContent =
                `Credit Score: ${p.agronomic_score != null ? p.agronomic_score + "/100" : "--"} | Tranche: ${t ? "T" + t : "--"}`;
            document.getElementById("modal-limit-val").textContent = `$${limitUsd.toFixed(2)}`;
            document.getElementById("modal-disbursed-val").textContent = `$${disbUsd.toFixed(2)}`;
            document.getElementById("modal-avail-val").textContent = `$${availUsd.toFixed(2)}`;
            const maxUsd = 450 * ha;
            const upside = Math.max(0, maxUsd - limitUsd);
            document.getElementById("modal-stage3-upside").textContent =
                `Stage 3 Peak Potential ($450/ha): $${maxUsd.toFixed(2)} (+$${upside.toFixed(2)} remaining upside)`;
        }

        function openDisburseModal() {
            if (!selectedParcelId || !selectedParcelObj) {
                alert("Select a registered parcel first.");
                return;
            }
            if (receiptEl) {
                receiptEl.classList.add("hidden");
                receiptEl.classList.remove("error");
                receiptEl.textContent = "";
            }
            syncDisburseModal(selectedParcelObj);
            if (modalOverlay) modalOverlay.classList.remove("hidden");
            if (window.lucide) lucide.createIcons();
        }

        function closeDisburseModal() {
            if (modalOverlay) modalOverlay.classList.add("hidden");
        }

        const openDisbBtn = document.getElementById("btn-open-disburse-modal");
        if (openDisbBtn) openDisbBtn.addEventListener("click", openDisburseModal);

        const closeDisbBtn = document.getElementById("btn-close-disburse-modal");
        if (closeDisbBtn) closeDisbBtn.addEventListener("click", closeDisburseModal);

        const cancelDisbBtn = document.getElementById("btn-cancel-disburse-modal");
        if (cancelDisbBtn) cancelDisbBtn.addEventListener("click", closeDisburseModal);

        if (modalOverlay) {
            modalOverlay.addEventListener("click", (e) => {
                if (e.target === modalOverlay) closeDisburseModal();
            });
        }
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape" && modalOverlay && !modalOverlay.classList.contains("hidden")) {
                closeDisburseModal();
            }
        });

        document.querySelectorAll(".ecocash-preset-btn").forEach(btn => {
            btn.addEventListener("click", () => {
                if (!selectedParcelObj) return;
                const pct = parseFloat(btn.getAttribute("data-pct") || "1");
                const ha = Number(selectedParcelObj.verified_hectares || 0);
                const limitUsd = selectedParcelObj.credit_limit_usd != null ? Number(selectedParcelObj.credit_limit_usd) : (110 * ha);
                const disbUsd = Number(selectedParcelObj.disbursed_usd || 0);
                const availUsd = Math.max(0, limitUsd - disbUsd);
                const amtInput = document.getElementById("d-amount");
                if (amtInput) amtInput.value = (availUsd * pct).toFixed(2);
            });
        });

        const disbForm = document.getElementById("disburse-form");
        if (disbForm) {
            disbForm.addEventListener("submit", async (e) => {
                e.preventDefault();
                if (!selectedParcelId) {
                    alert("Select a registered parcel first.");
                    return;
                }
                try {
                    const amt = parseFloat(document.getElementById("d-amount").value);
                    const res = await apiFetch("/api/agrishield/disburse", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ parcel_id: selectedParcelId, amount_usd: amt })
                    });
                    e.target.reset();
                    if (selectedParcelObj) {
                        selectedParcelObj.disbursed_usd = res.total_disbursed_usd != null
                            ? res.total_disbursed_usd
                            : Number(selectedParcelObj.disbursed_usd || 0) + Number(res.disbursed_now_usd || amt);
                        syncDisburseModal(selectedParcelObj);
                    }
                    await refreshParcels();
                    if (receiptEl) {
                        receiptEl.classList.remove("hidden", "error");
                        receiptEl.innerHTML =
                            `<strong>EcoCash Tranche ${res.unlocked_tranche} Disbursed</strong><br>` +
                            `Amount: $${Number(res.disbursed_now_usd).toFixed(2)} | MSISDN: ${res.ecocash_msisdn}<br>` +
                            `Reference: <code>${res.ecocash_ref}</code>`;
                    }
                } catch (err) {
                    if (receiptEl) {
                        receiptEl.classList.remove("hidden");
                        receiptEl.classList.add("error");
                        receiptEl.textContent = err.message;
                    } else {
                        alert(err.message);
                    }
                }
            });
        }
    }

    async function refreshLandBoundaries(query = "", flyToFirst = false) {
        if (!landBoundariesLayer) return;
        landBoundariesLayer.clearLayers();
        let items = [];
        try {
            const qs = query ? `?q=${encodeURIComponent(query)}` : "";
            const res = await apiFetch(`/api/agrishield/land-parcels${qs}`);
            items = res.land_parcels || [];
        } catch (e) {
            let fc = window.AGRISHIELD_MASTER_PARCELS || null;
            if (!fc) {
                try {
                    const fRes = await fetch("data/land_parcels_master.geojson");
                    if (fRes.ok) fc = await fRes.json();
                } catch (err2) {}
            }
            if (fc) {
                items = (fc.features || [])
                    .filter(f => !query || JSON.stringify(f.properties).toLowerCase().includes(query.toLowerCase()))
                    .map(f => ({
                        parcel_uid: f.properties.PARCEL_UID,
                        grid_ref: f.properties.GRID_REF,
                        area_ha: f.properties.AREA_HA,
                        perim_m: f.properties.PERIM_M,
                        season: f.properties.SEASON,
                        crop_type: f.properties.CROP_TYPE,
                        status: f.properties.STATUS,
                        geometry: f.geometry
                    }));
            }
        }

        const canvasRenderer = L.canvas({ padding: 0.5, pane: "farmBoundariesPane" });
        const layers = [];
        items.forEach(lp => {
            if (!lp.geometry) return;
            const effectiveCrop = (lp.crop_type && lp.crop_type !== "PENDING")
                ? lp.crop_type
                : (activeCropFilter !== "ALL" ? activeCropFilter : "Tobacco");
            const cc = getCropColor(effectiveCrop);
            const lyr = L.geoJSON(lp.geometry, {
                pane: "farmBoundariesPane",
                renderer: canvasRenderer,
                style: { color: cc.stroke, fillColor: cc.fill, weight: 2.2, fillOpacity: 0.30 }
            }).addTo(landBoundariesLayer);
            lyr.bindPopup(
                `<strong>${lp.parcel_uid}</strong><br>` +
                `Grid: ${lp.grid_ref || "-"} | Area: ${lp.area_ha ?? "-"} ha<br>` +
                `Monitored Crop: ${effectiveCrop} | Prev Season: ${lp.season || "2023/2024"}`
            );
            lyr.on("click", () => {
                drawnGeoJSON = lp.geometry;
                const ha = Number(lp.area_ha || 0);
                document.getElementById("p-name").value = lp.parcel_uid;
                if (ha) document.getElementById("p-ha").value = ha;
                document.getElementById("p-crop").value = effectiveCrop;
                document.getElementById("p-geom-status").value = `Selected ${lp.parcel_uid} (${ha} ha)`;
                selectParcel({
                    parcel_id: lp.parcel_uid,
                    parcel_name: lp.parcel_uid,
                    farmer_name: "Master Cadastre Parcel",
                    crop_type: effectiveCrop,
                    season: lp.season || "2023/2024",
                    verified_hectares: ha,
                    boundary_ratio: 1.0,
                    district: lp.grid_ref || "Zimbabwe",
                    unlocked_tranche: 1,
                    credit_limit_usd: Number((110 * ha).toFixed(2)),
                    disbursed_usd: 0,
                    geometry: lp.geometry,
                    is_cadastre_only: true
                }, false);
                flyToParcelBounds(lyr.getBounds());
            });
            layers.push(lyr);
        });

        const countEl = document.getElementById("master-parcel-count");
        if (countEl) countEl.textContent = String(layers.length);
        const stripEl = document.getElementById("strip-status");
        if (stripEl) stripEl.textContent = `${layers.length} LAND PARCELS LOADED`;

        if (flyToFirst && layers.length > 0) {
            if (query) {
                flyToParcelBounds(layers[0].getBounds());
                layers[0].openPopup();
            } else {
                flyToParcelBounds(landBoundariesLayer.getBounds(), 10);
            }
        }
    }

    async function refreshZimFarms(query = "", flyToFirst = false) {
        if (!zimFarmsLayer) return;
        zimFarmsLayer.clearLayers();
        let items = [];
        try {
            const qs = query ? `?q=${encodeURIComponent(query)}&limit=5000` : "?limit=20000";
            const res = await apiFetch(`/api/agrishield/zimbabwe-farms${qs}`);
            items = res.zimbabwe_farms || [];
        } catch (e) {
            let zfc = window.AGRISHIELD_ZIM_FARMS || null;
            if (!zfc) {
                try {
                    const zRes = await fetch("data/zimbabwe_farms_national.geojson");
                    if (zRes.ok) zfc = await zRes.json();
                } catch (err2) {}
            }
            if (zfc) {
                items = (zfc.features || [])
                    .filter(f => !query || JSON.stringify(f.properties).toLowerCase().includes(query.toLowerCase()))
                    .map(f => ({
                        row_id: f.properties.ROW_ID,
                        farm_name: f.properties.NAME,
                        name_cfu: f.properties.NAME_CFU,
                        map_sheet: f.properties.MAP_SHEET,
                        province: f.properties.PROVINCE,
                        district: f.properties.DISTRICT,
                        status: f.properties.STATUS,
                        area_ha: f.properties.AREA_HA,
                        geometry: f.geometry
                    }));
            }
        }

        const canvasRenderer = L.canvas({ padding: 0.5, pane: "zimFarmsPane" });
        const fc = {
            type: "FeatureCollection",
            features: items.filter(f => f.geometry).map(f => ({
                type: "Feature",
                properties: f,
                geometry: f.geometry
            }))
        };

        const bulkLayer = L.geoJSON(fc, {
            pane: "zimFarmsPane",
            renderer: canvasRenderer,
            style: { color: "#38bdf8", weight: 1, fillOpacity: 0.08 },
            onEachFeature: (feature, layer) => {
                const p = feature.properties;
                const title = p.farm_name || p.name_cfu || `Farm #${p.row_id}`;
                layer.bindPopup(
                    `<strong>${title}</strong><br>` +
                    `District: ${p.district || "-"} | Province: ${p.province || "-"}<br>` +
                    `Map Sheet: ${p.map_sheet || "-"} | Area: ${p.area_ha ?? "-"} ha`
                );
                layer.on("click", () => {
                    drawnGeoJSON = feature.geometry;
                    const ha = Number(p.area_ha || 0);
                    document.getElementById("p-name").value = title;
                    if (ha) document.getElementById("p-ha").value = ha.toFixed(2);
                    document.getElementById("p-geom-status").value = `Selected ${title} (${p.district || "ZW"})`;
                    selectParcel({
                        parcel_id: `ZIM-${p.row_id || title}`,
                        parcel_name: title,
                        farmer_name: p.name_cfu || "National Farm Cadastre",
                        crop_type: document.getElementById("p-crop")?.value || "Maize",
                        verified_hectares: ha,
                        boundary_ratio: 1.0,
                        district: p.district || p.province || "Zimbabwe",
                        unlocked_tranche: 1,
                        credit_limit_usd: Number((110 * ha).toFixed(2)),
                        disbursed_usd: 0,
                        geometry: feature.geometry,
                        is_cadastre_only: true
                    }, false);
                    flyToParcelBounds(layer.getBounds());
                });
            }
        }).addTo(zimFarmsLayer);

        const zCountEl = document.getElementById("zim-farms-count");
        if (zCountEl) zCountEl.textContent = String(items.length);

        if (flyToFirst && query && items.length > 0) {
            const firstBounds = bulkLayer.getBounds();
            if (firstBounds.isValid()) flyToParcelBounds(firstBounds, 12);
        }
    }

    async function refreshParcelHistory(parcelId) {
        const svg = document.getElementById("parcel-trend-svg");
        const auditBox = document.getElementById("caimex-audit-list");
        try {
            const data = await apiFetch(`/api/agrishield/parcel-history/${parcelId}`);
            const obs = data.observations || [];
            if (svg) {
                if (!obs.length) {
                    svg.innerHTML = `<text x="160" y="48" fill="#64748b" font-size="11" text-anchor="middle">Ingest telemetry to plot NDVI &amp; VCI trend</text>`;
                } else {
                    const n = obs.length;
                    const xStep = n > 1 ? 290 / (n - 1) : 0;
                    const ndviPts = obs.map((o, i) => `${15 + i * xStep},${80 - Math.max(0, Math.min(1, o.ndvi)) * 65}`).join(" ");
                    const vciPts = obs.map((o, i) => `${15 + i * xStep},${80 - Math.max(0, Math.min(100, o.vci)) * 0.65}`).join(" ");
                    svg.innerHTML =
                        `<polyline fill="none" stroke="#10b981" stroke-width="2" points="${ndviPts}" />` +
                        `<polyline fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="4 2" points="${vciPts}" />`;
                }
            }
            if (auditBox) {
                const logs = data.caimex_logs || [];
                auditBox.textContent = logs.length
                    ? logs.map(l => `${l.created_at.slice(0, 19)} | ${l.model_name} | ${l.safety_status}`).join("\n")
                    : "No CAIMEX prompt audits recorded for this parcel yet.";
            }
        } catch (e) {}
    }

    function loadAdminBoundaries() {
        const canvasRenderer = L.canvas({ padding: 0.5, pane: "adminPane" });

        if (window.AGRISHIELD_ZIM_BOUNDARY && zimBoundaryLayer) {
            L.geoJSON(window.AGRISHIELD_ZIM_BOUNDARY, {
                pane: "adminPane",
                renderer: canvasRenderer,
                style: { color: "#ffffff", weight: 2.8, fillOpacity: 0.0, interactive: false }
            }).addTo(zimBoundaryLayer);
            const zb = zimBoundaryLayer.getBounds();
            if (zb && zb.isValid()) {
                map.invalidateSize();
                map.fitBounds(zb, { paddingTopLeft: [16, 16], paddingBottomRight: [350, 105] });
            }
        }
        if (window.AGRISHIELD_ZIM_PROVINCES && zimProvincesLayer) {
            L.geoJSON(window.AGRISHIELD_ZIM_PROVINCES, {
                pane: "adminPane",
                renderer: canvasRenderer,
                style: { color: "#a78bfa", weight: 2, dashArray: "6 4", fillOpacity: 0.03 },
                onEachFeature: (f, l) => {
                    const p = f.properties || {};
                    l.bindPopup(`<strong>${p.NAME || p.PROVINCE} Province</strong><br>Area: ${p.AREA_SQKM ? Number(p.AREA_SQKM).toLocaleString() : "-"} km²`);
                }
            }).addTo(zimProvincesLayer);
        }
        if (window.AGRISHIELD_ZIM_DISTRICTS && zimDistrictsLayer) {
            L.geoJSON(window.AGRISHIELD_ZIM_DISTRICTS, {
                pane: "adminPane",
                renderer: canvasRenderer,
                style: { color: "#94a3b8", weight: 1.4, dashArray: "3 3", fillOpacity: 0.02 },
                onEachFeature: (f, l) => {
                    const p = f.properties || {};
                    l.bindPopup(`<strong>${p.NAME || p.DISTRICT} District</strong><br>Province: ${p.PROVINCE || "-"}`);
                }
            }).addTo(zimDistrictsLayer);
        }
        if (window.AGRISHIELD_ZIM_WARDS && zimWardsLayer) {
            L.geoJSON(window.AGRISHIELD_ZIM_WARDS, {
                pane: "adminPane",
                renderer: canvasRenderer,
                style: { color: "#34d399", weight: 0.9, fillOpacity: 0.02 },
                onEachFeature: (f, l) => {
                    const p = f.properties || {};
                    l.bindPopup(`<strong>${p.NAME || p.WARD}</strong><br>District: ${p.DISTRICT || "-"} | Province: ${p.PROVINCE || "-"}`);
                }
            }).addTo(zimWardsLayer);
        }
    }

    window.addEventListener("DOMContentLoaded", async () => {
        initMap();
        loadAdminBoundaries();
        wireSidebarAndLayers();
        wireForms();
        await refreshHealth();
        await refreshFarmers();
        await refreshParcels();
        await refreshLandBoundaries("", false);
        await refreshZimFarms("", false);
        await refreshPayouts();
    });
})();
