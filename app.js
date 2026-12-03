/**
 * AgriShield Standalone Application (agrishield.co.zw)
 * Connects strictly to FastAPI + PostgreSQL/PostGIS + CAIMEX AI.
 * Zero dummy profiles, zero hardcoded mock records.
 */
(function () {
    const isLocal = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    const DEFAULT_API = isLocal ? "http://127.0.0.1:8001" : "https://api.agrishield.co.zw";

    function getApiBase() {
        const saved = localStorage.getItem("agrishield_api_base");
        return (saved && saved.trim()) ? saved.trim().replace(/\/+$/, "") : DEFAULT_API;
    }

    let drawnGeoJSON = null;
    let selectedParcelId = null;
    let map, drawnItems, parcelLayerGroup;

    function initMap() {
        map = L.map("map").setView([-19.0154, 29.1549], 6);
        L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
            attribution: "Esri World Imagery | AgriShield PostGIS"
        }).addTo(map);

        drawnItems = new L.FeatureGroup();
        map.addLayer(drawnItems);
        parcelLayerGroup = new L.FeatureGroup();
        map.addLayer(parcelLayerGroup);

        const drawControl = new L.Control.Draw({
            draw: { polyline: false, rectangle: true, circle: false, marker: false, circlemarker: false, polygon: true },
            edit: { featureGroup: drawnItems }
        });
        map.addControl(drawControl);

        map.on(L.Draw.Event.CREATED, function (e) {
            drawnItems.clearLayers();
            drawnItems.addLayer(e.layer);
            drawnGeoJSON = e.layer.toGeoJSON().geometry;
            document.getElementById("p-geom-status").value = "Polygon captured (ready for PostGIS)";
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
                dbPill.className = "pill";
                dbPill.textContent = `PostGIS Live (${h.counts.parcels || 0} Parcels)`;
            } else {
                dbPill.className = "pill offline";
                dbPill.textContent = "PostGIS Disconnected";
            }
            if (h.caimex_configured) {
                caimexPill.className = "pill";
                caimexPill.textContent = `CAIMEX Ready (${h.caimex_model})`;
            } else {
                caimexPill.className = "pill offline";
                caimexPill.textContent = "CAIMEX Key Needed";
            }
        } catch (e) {
            dbPill.className = "pill offline";
            dbPill.textContent = "Backend Offline";
            caimexPill.className = "pill offline";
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
            const parcels = data.parcels || [];
            if (!parcels.length) {
                box.textContent = "No parcels registered in PostGIS yet.";
                return;
            }
            box.innerHTML = "";
            parcels.forEach(p => {
                const div = document.createElement("div");
                div.className = `parcel-item ${p.parcel_id === selectedParcelId ? "active" : ""}`;
                div.innerHTML = `
                    <strong>${p.parcel_name}</strong> (${p.crop_type})<br>
                    <span style="color:#94a3b8;">Farmer: ${p.farmer_name} | ${p.verified_hectares} ha verified</span>
                `;
                div.addEventListener("click", () => selectParcel(p));
                box.appendChild(div);

                if (p.geometry) {
                    const layer = L.geoJSON(p.geometry, {
                        style: { color: "#10b981", weight: 2.5, fillOpacity: 0.2 }
                    }).addTo(parcelLayerGroup);
                    layer.on("click", () => selectParcel(p));
                }
            });
        } catch (e) {
            box.textContent = `Unable to reach PostGIS (${e.message}).`;
        }
    }

    function selectParcel(p) {
        selectedParcelId = p.parcel_id;
        document.getElementById("selected-parcel-lbl").textContent =
            `Active: ${p.parcel_name} (${p.farmer_name}) — ${p.verified_hectares} ha (Boundary Ratio: ${p.boundary_ratio})`;
        document.getElementById("m-score").textContent = p.agronomic_score != null ? `${p.agronomic_score}/100` : "--";
        document.getElementById("m-yield").textContent = p.predicted_yield_t_ha != null ? `${p.predicted_yield_t_ha} t/ha` : "--";
        document.getElementById("m-tranche").textContent = p.unlocked_tranche != null ? `Tranche ${p.unlocked_tranche}` : "--";
        document.getElementById("m-limit").textContent = p.credit_limit_usd != null ? `$${p.credit_limit_usd}` : "--";
        if (p.geometry) {
            map.fitBounds(L.geoJSON(p.geometry).getBounds(), { padding: [40, 40] });
        }
        refreshParcels();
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
                alert("Draw the farm polygon on the map first.");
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
                document.getElementById("p-geom-status").value = "Draw polygon on map using top-left tool";
                e.target.reset();
                selectedParcelId = res.parcel.parcel_id;
                await refreshParcels();
                await refreshHealth();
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
            try {
                const res = await apiFetch("/api/agrishield/telemetry", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        parcel_id: selectedParcelId,
                        ndvi: parseFloat(document.getElementById("t-ndvi").value),
                        ndre: parseFloat(document.getElementById("t-ndre").value),
                        ndwi: parseFloat(document.getElementById("t-ndwi").value),
                        vci: parseFloat(document.getElementById("t-vci").value)
                    })
                });
                await refreshParcels();
                await refreshHealth();
                if (res.parametric_payout) {
                    alert(`Parametric Drought Triggered! EcoCash Payout $${res.parametric_payout.payout_usd} (Ref: ${res.parametric_payout.ecocash_ref})`);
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

        document.getElementById("caimex-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            if (!selectedParcelId) {
                alert("Select a parcel first.");
                return;
            }
            const out = document.getElementById("caimex-out");
            out.textContent = "Querying CAIMEX open-weight AI...";
            try {
                const res = await apiFetch("/api/agrishield/caimex-advise", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        parcel_id: selectedParcelId,
                        question: document.getElementById("c-q").value
                    })
                });
                out.textContent = `[${res.model}]\n${res.response}`;
            } catch (err) {
                out.textContent = `CAIMEX error: ${err.message}`;
            }
        });
    }

    window.addEventListener("DOMContentLoaded", async () => {
        initMap();
        wireForms();
        await refreshHealth();
        await refreshFarmers();
        await refreshParcels();
    });
})();
