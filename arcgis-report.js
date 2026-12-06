/**
 * ============================================================================
 * AGRISHIELD — ARCGIS-STANDARD CARTOGRAPHIC PDF REPORT & EMAIL SHARE ENGINE
 * Generates an A4 technical monitoring map report with:
 *  - Map Neatline & Graticule Coordinate Ticks (WGS84)
 *  - North Arrow & Dynamic Metric Scale Bar
 *  - Exact Vector Parcel Geometry + Legend + Dual-CRS (WGS84 / Arc 1950 UTM 36S)
 *  - 6-Crop Biophysical Telemetry, Credit Score, Tranche & Parametric Status
 * ============================================================================
 */
(function () {
    const CROP_PALETTE = {
        Tobacco:    { fill: "rgba(245, 158, 11, 0.36)", stroke: "#b45309", label: "Tobacco" },
        Maize:      { fill: "rgba(16, 185, 129, 0.36)", stroke: "#047857", label: "Maize" },
        Soybeans:   { fill: "rgba(132, 204, 22, 0.36)", stroke: "#4d7c0f", label: "Soybeans" },
        Wheat:      { fill: "rgba(234, 179, 8, 0.38)",  stroke: "#a16207", label: "Wheat" },
        Cotton:     { fill: "rgba(56, 189, 248, 0.36)", stroke: "#0369a1", label: "Cotton" },
        Groundnuts: { fill: "rgba(249, 115, 22, 0.36)", stroke: "#c2410c", label: "Groundnuts" }
    };

    function getCropStyle(cropRaw) {
        const s = String(cropRaw || "Tobacco").toLowerCase();
        if (s.includes("maize")) return CROP_PALETTE.Maize;
        if (s.includes("soy")) return CROP_PALETTE.Soybeans;
        if (s.includes("wheat")) return CROP_PALETTE.Wheat;
        if (s.includes("cotton")) return CROP_PALETTE.Cotton;
        if (s.includes("groundnut")) return CROP_PALETTE.Groundnuts;
        return CROP_PALETTE.Tobacco;
    }

    function toArc1950Approx(lat, lng) {
        const zone = lng >= 30 ? 36 : 35;
        const lon0 = zone === 36 ? 33.0 : 27.0;
        const easting = 500000 + (lng - lon0) * 105200;
        const northing = 10000000 + lat * 110680;
        return { zone, easting: easting.toFixed(2), northing: northing.toFixed(2) };
    }

    function extractOuterRing(geometry) {
        if (!geometry || !geometry.coordinates) return [];
        if (geometry.type === "Polygon") return geometry.coordinates[0] || [];
        if (geometry.type === "MultiPolygon") return (geometry.coordinates[0] && geometry.coordinates[0][0]) || [];
        return [];
    }

    function haversineMeters(lat1, lon1, lat2, lon2) {
        const R = 6371000;
        const toRad = d => (d * Math.PI) / 180;
        const dLat = toRad(lat2 - lat1);
        const dLon = toRad(lon2 - lon1);
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
        return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function formatDMS(deg, isLat) {
        const hemi = isLat ? (deg < 0 ? "S" : "N") : (deg < 0 ? "W" : "E");
        const abs = Math.abs(deg);
        const d = Math.floor(abs);
        const mFloat = (abs - d) * 60;
        const m = Math.floor(mFloat);
        const s = Math.round((mFloat - m) * 60);
        if (s === 60) return `${d}°${String(m + 1).padStart(2, "0")}'00"${hemi}`;
        return `${d}°${String(m).padStart(2, "0")}'${String(s).padStart(2, "0")}"${hemi}`;
    }

    function drawCompassRose(ctx, cx, cy, r) {
        ctx.save();
        // Minor diagonal points (NE, SE, SW, NW)
        const minor = [45, 135, 225, 315];
        minor.forEach(ang => {
            const rad = (ang * Math.PI) / 180;
            const pTip = [cx + Math.sin(rad) * (r * 0.65), cy - Math.cos(rad) * (r * 0.65)];
            const radL = ((ang - 22) * Math.PI) / 180;
            const radR = ((ang + 22) * Math.PI) / 180;
            const pL = [cx + Math.sin(radL) * (r * 0.22), cy - Math.cos(radL) * (r * 0.22)];
            const pR = [cx + Math.sin(radR) * (r * 0.22), cy - Math.cos(radR) * (r * 0.22)];
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(pTip[0], pTip[1]); ctx.lineTo(pR[0], pR[1]); ctx.closePath();
            ctx.fillStyle = "#0f172a"; ctx.fill();
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(pTip[0], pTip[1]); ctx.lineTo(pL[0], pL[1]); ctx.closePath();
            ctx.fillStyle = "#ffffff"; ctx.fill();
            ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 0.8; ctx.stroke();
        });
        // Major cardinal points (N, E, S, W)
        [0, 90, 180, 270].forEach(ang => {
            const rad = (ang * Math.PI) / 180;
            const pTip = [cx + Math.sin(rad) * r, cy - Math.cos(rad) * r];
            const radL = ((ang - 22) * Math.PI) / 180;
            const radR = ((ang + 22) * Math.PI) / 180;
            const pL = [cx + Math.sin(radL) * (r * 0.24), cy - Math.cos(radL) * (r * 0.24)];
            const pR = [cx + Math.sin(radR) * (r * 0.24), cy - Math.cos(radR) * (r * 0.24)];
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(pTip[0], pTip[1]); ctx.lineTo(pR[0], pR[1]); ctx.closePath();
            ctx.fillStyle = "#0f172a"; ctx.fill();
            ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(pTip[0], pTip[1]); ctx.lineTo(pL[0], pL[1]); ctx.closePath();
            ctx.fillStyle = "#ffffff"; ctx.fill();
            ctx.strokeStyle = "#0f172a"; ctx.lineWidth = 1; ctx.stroke();
        });
        ctx.fillStyle = "#0f172a";
        ctx.font = "bold 12px Georgia, 'Times New Roman', serif";
        ctx.textAlign = "center";
        ctx.fillText("N", cx, cy - r - 6);
        ctx.fillText("S", cx, cy + r + 14);
        ctx.fillText("E", cx + r + 10, cy + 4);
        ctx.fillText("W", cx - r - 11, cy + 4);
        ctx.restore();
    }

    function lngLatToTile(lng, lat, z) {
        const n = Math.pow(2, z);
        const x = ((lng + 180) / 360) * n;
        const latRad = (lat * Math.PI) / 180;
        const y = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
        return { x, y };
    }

    function pickTileZoom(minLng, maxLng, mapW) {
        const span = Math.max(0.001, maxLng - minLng);
        const targetTiles = mapW / 256;
        const z = Math.round(Math.log2((360 / span) * targetTiles));
        return Math.max(8, Math.min(14, z));
    }

    function loadImageCORS(url) {
        return new Promise((resolve) => {
            const img = new Image();
            img.crossOrigin = "anonymous";
            const timer = setTimeout(() => resolve(null), 3500);
            img.onload = () => { clearTimeout(timer); resolve(img); };
            img.onerror = () => { clearTimeout(timer); resolve(null); };
            img.src = url;
        });
    }

    async function renderArcGISMapCanvas(parcel) {
        const canvas = document.createElement("canvas");
        canvas.width = 1100;
        canvas.height = 660;
        const ctx = canvas.getContext("2d");

        // Classic white cartographic sheet
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const padL = 62, padR = 62, padT = 42, padB = 42;
        const mapW = canvas.width - padL - padR;
        const mapH = canvas.height - padT - padB;

        // Light fallback background
        ctx.fillStyle = "#f4f6f8";
        ctx.fillRect(padL, padT, mapW, mapH);

        const ring = extractOuterRing(parcel.geometry);
        let minLng = 30.9, maxLng = 31.1, minLat = -17.9, maxLat = -17.7;
        if (ring.length >= 3) {
            const lngs = ring.map(pt => pt[0]);
            const lats = ring.map(pt => pt[1]);
            const rawMinLng = Math.min(...lngs), rawMaxLng = Math.max(...lngs);
            const rawMinLat = Math.min(...lats), rawMaxLat = Math.max(...lats);
            const dx = Math.max(0.004, (rawMaxLng - rawMinLng) * 0.72);
            const dy = Math.max(0.003, (rawMaxLat - rawMinLat) * 0.62);
            minLng = rawMinLng - dx; maxLng = rawMaxLng + dx;
            minLat = rawMinLat - dy; maxLat = rawMaxLat + dy;
        }

        // Preserve geographic aspect ratio inside map frame
        const dataW = maxLng - minLng;
        const dataH = maxLat - minLat;
        const targetRatio = mapW / mapH;
        if (dataW / dataH < targetRatio) {
            const extra = (dataH * targetRatio - dataW) / 2;
            minLng -= extra; maxLng += extra;
        } else {
            const extra = (dataW / targetRatio - dataH) / 2;
            minLat -= extra; maxLat += extra;
        }

        const project = (lng, lat) => {
            const x = padL + ((lng - minLng) / (maxLng - minLng)) * mapW;
            const y = padT + mapH - ((lat - minLat) / (maxLat - minLat)) * mapH;
            return [x, y];
        };

        // Clip basemap and vector layers strictly inside the map neatline
        ctx.save();
        ctx.beginPath();
        ctx.rect(padL, padT, mapW, mapH);
        ctx.clip();

        // Fetch & draw real Esri ArcGIS World Topo Map tiles (no "Map data not yet available" watermarks)
        const z = pickTileZoom(minLng, maxLng, mapW);
        const tl = lngLatToTile(minLng, maxLat, z);
        const br = lngLatToTile(maxLng, minLat, z);
        const tx0 = Math.floor(tl.x), tx1 = Math.floor(br.x);
        const ty0 = Math.floor(tl.y), ty1 = Math.floor(br.y);
        const tileJobs = [];
        if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 30) {
            for (let tx = tx0; tx <= tx1; tx++) {
                for (let ty = ty0; ty <= ty1; ty++) {
                    const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${ty}/${tx}`;
                    tileJobs.push(loadImageCORS(url).then(img => ({ img, tx, ty })));
                }
            }
            const loadedTiles = await Promise.all(tileJobs);
            const spanX = br.x - tl.x;
            const spanY = br.y - tl.y;
            loadedTiles.forEach(({ img, tx, ty }) => {
                if (!img) return;
                const dx = padL + ((tx - tl.x) / spanX) * mapW;
                const dy = padT + ((ty - tl.y) / spanY) * mapH;
                const dw = (1 / spanX) * mapW + 1;
                const dh = (1 / spanY) * mapH + 1;
                ctx.globalAlpha = 0.55;
                ctx.drawImage(img, dx, dy, dw, dh);
                ctx.globalAlpha = 1.0;
            });
        }

        // Draw District Boundaries & red serif labels (Study Area Map style)
        const districtsFC = window.AGRISHIELD_DISTRICTS;
        if (districtsFC && districtsFC.features) {
            ctx.strokeStyle = "rgba(220, 38, 38, 0.55)";
            ctx.lineWidth = 1.1;
            districtsFC.features.forEach(feat => {
                const g = feat.geometry;
                if (!g || !g.coordinates) return;
                const polys = g.type === "Polygon" ? [g.coordinates] : (g.type === "MultiPolygon" ? g.coordinates : []);
                let sumX = 0, sumY = 0, cnt = 0;
                polys.forEach(poly => {
                    const r = poly[0];
                    if (!r || r.length < 3) return;
                    ctx.beginPath();
                    r.forEach((pt, idx) => {
                        const [px, py] = project(pt[0], pt[1]);
                        if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                        if (px >= padL && px <= padL + mapW && py >= padT && py <= padT + mapH) {
                            sumX += px; sumY += py; cnt++;
                        }
                    });
                    ctx.stroke();
                });
                const dName = feat.properties?.NAME_2 || feat.properties?.DISTRICT || feat.properties?.NAME;
                if (dName && cnt > 0) {
                    ctx.fillStyle = "#dc2626";
                    ctx.font = "13px Georgia, 'Times New Roman', serif";
                    ctx.textAlign = "center";
                    ctx.fillText(String(dName), sumX / cnt, sumY / cnt);
                }
            });
        }

        // Draw nearby Master Cadastre Parcels context if loaded
        const masterFC = window.AGRISHIELD_MASTER_PARCELS;
        if (masterFC && masterFC.features) {
            ctx.strokeStyle = "rgba(14, 116, 144, 0.55)";
            ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
            ctx.lineWidth = 1;
            masterFC.features.forEach(feat => {
                const r = extractOuterRing(feat.geometry);
                if (r.length < 3) return;
                const lng0 = r[0][0], lat0 = r[0][1];
                if (lng0 < minLng - 0.05 || lng0 > maxLng + 0.05 || lat0 < minLat - 0.05 || lat0 > maxLat + 0.05) return;
                ctx.beginPath();
                r.forEach((pt, idx) => {
                    const [px, py] = project(pt[0], pt[1]);
                    if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
                });
                ctx.closePath();
                ctx.fill();
                ctx.stroke();
            });
        }

        const cropStyle = getCropStyle(parcel.crop_type);

        // Draw Selected Study Area / Farm Boundary (Crop-Specific Internal Color + Bold ArcGIS Outline)
        if (ring.length >= 3) {
            ctx.beginPath();
            ring.forEach((pt, idx) => {
                const [px, py] = project(pt[0], pt[1]);
                if (idx === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            });
            ctx.closePath();
            ctx.fillStyle = cropStyle.fill;
            ctx.fill();
            ctx.lineWidth = 2.8;
            ctx.strokeStyle = "#000000";
            ctx.stroke();

            // Green triangle vertex markers (classic ArcGIS settlement/station style)
            ring.slice(0, -1).forEach((pt, idx) => {
                if (idx % Math.max(1, Math.floor(ring.length / 18)) !== 0) return;
                const [px, py] = project(pt[0], pt[1]);
                ctx.beginPath();
                ctx.moveTo(px, py - 5);
                ctx.lineTo(px + 4.5, py + 3.5);
                ctx.lineTo(px - 4.5, py + 3.5);
                ctx.closePath();
                ctx.fillStyle = "#22c55e";
                ctx.fill();
                ctx.strokeStyle = "#0f172a";
                ctx.lineWidth = 0.8;
                ctx.stroke();
            });
        }

        // Graticule + Crosshair intersections inside map frame (ArcGIS Standard)
        const stepsX = 6, stepsY = 4;
        ctx.strokeStyle = "rgba(15, 23, 42, 0.35)";
        ctx.lineWidth = 0.9;
        for (let ix = 1; ix < stepsX; ix++) {
            const gx = padL + (mapW * ix) / stepsX;
            for (let iy = 1; iy < stepsY; iy++) {
                const gy = padT + (mapH * iy) / stepsY;
                ctx.beginPath();
                ctx.moveTo(gx - 5, gy); ctx.lineTo(gx + 5, gy);
                ctx.moveTo(gx, gy - 5); ctx.lineTo(gx, gy + 5);
                ctx.stroke();
            }
        }
        ctx.restore();

        // Outer Map Frame Neatline + Interior Graticule Ticks (no corner overlaps!)
        ctx.strokeStyle = "#000000";
        ctx.lineWidth = 1.6;
        ctx.strokeRect(padL, padT, mapW, mapH);

        ctx.fillStyle = "#0f172a";
        ctx.font = "10.5px Georgia, 'Times New Roman', serif";
        for (let ix = 1; ix < stepsX; ix++) {
            const gx = padL + (mapW * ix) / stepsX;
            const lonVal = minLng + ((maxLng - minLng) * ix) / stepsX;
            const label = formatDMS(lonVal, false);
            ctx.beginPath(); ctx.moveTo(gx, padT); ctx.lineTo(gx, padT - 6); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(gx, padT + mapH); ctx.lineTo(gx, padT + mapH + 6); ctx.stroke();
            ctx.textAlign = "center";
            ctx.fillText(label, gx, padT - 10);
            ctx.fillText(label, gx, padT + mapH + 17);
        }
        for (let iy = 1; iy < stepsY; iy++) {
            const gy = padT + (mapH * iy) / stepsY;
            const latVal = maxLat - ((maxLat - minLat) * iy) / stepsY;
            const label = formatDMS(latVal, true);
            ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(padL - 6, gy); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(padL + mapW, gy); ctx.lineTo(padL + mapW + 6, gy); ctx.stroke();

            // Vertical rotated latitude labels on Left & Right margins (exact ArcGIS Pro/ArcMap style)
            ctx.save();
            ctx.translate(padL - 12, gy);
            ctx.rotate(-Math.PI / 2);
            ctx.textAlign = "center";
            ctx.fillText(label, 0, 0);
            ctx.restore();

            ctx.save();
            ctx.translate(padL + mapW + 17, gy);
            ctx.rotate(Math.PI / 2);
            ctx.textAlign = "center";
            ctx.fillText(label, 0, 0);
            ctx.restore();
        }

        // Top-Center Serif Title Card (ArcGIS Study Area Standard)
        const titleName = String(parcel.parcel_name || parcel.parcel_uid || "FARM PARCEL").toUpperCase();
        const subTitle = `${parcel.crop_type || "CASH CROP"} (${parcel.verified_hectares || parcel.area_ha || "--"} ha) — ${parcel.district || "ZIMBABWE"}`;
        ctx.fillStyle = "rgba(255, 255, 255, 0.90)";
        ctx.fillRect(padL + mapW / 2 - 210, padT + 6, 420, 44);
        ctx.fillStyle = "#000000";
        ctx.textAlign = "center";
        ctx.font = "bold 16px Georgia, 'Times New Roman', serif";
        ctx.fillText(`STUDY AREA - ${titleName}`, padL + mapW / 2, padT + 25);
        ctx.font = "bold 11px Georgia, 'Times New Roman', serif";
        ctx.fillText(subTitle.toUpperCase(), padL + mapW / 2, padT + 42);

        // Classic 8-Point Compass Rose (Top-Right)
        drawCompassRose(ctx, padL + mapW - 58, padT + 62, 28);

        // Classic Alternating Black/White Segmented Scale Bar (Bottom-Center-Left, away from attribution)
        const midLat = (minLat + maxLat) / 2;
        const frameMeters = haversineMeters(midLat, minLng, midLat, maxLng);
        const targetMeters = frameMeters * 0.24;
        const niceSteps = [100, 200, 400, 500, 1000, 2000, 4000, 10000, 20000, 40000];
        const barMeters = niceSteps.reduce((prev, cur) => (Math.abs(cur - targetMeters) < Math.abs(prev - targetMeters) ? cur : prev), 500);
        const barPx = Math.max(120, Math.min(230, (barMeters / frameMeters) * mapW));
        const sx = padL + 225;
        const sy = padT + mapH - 36;
        const segW = barPx / 4;
        for (let s = 0; s < 4; s++) {
            ctx.fillStyle = s % 2 === 0 ? "#000000" : "#ffffff";
            ctx.fillRect(sx + s * segW, sy, segW, 7);
            ctx.strokeStyle = "#000000";
            ctx.lineWidth = 1;
            ctx.strokeRect(sx + s * segW, sy, segW, 7);
        }
        ctx.fillStyle = "#000000";
        ctx.font = "11px Arial, sans-serif";
        const useKm = barMeters >= 1000;
        const unitLabel = useKm ? "Kilometers" : "Meters";
        const maxVal = useKm ? barMeters / 1000 : barMeters;
        ctx.textAlign = "center";
        ctx.fillText("0", sx, sy + 20);
        ctx.fillText(String(maxVal / 2), sx + barPx / 2, sy + 20);
        ctx.fillText(String(maxVal), sx + barPx, sy + 20);
        ctx.textAlign = "left";
        ctx.fillText(unitLabel, sx + barPx + 8, sy + 8);

        // Mint-Teal Inset Legend Box (Bottom-Left, exact Study Area Map style)
        const legX = padL + 2;
        const legY = padT + mapH - 122;
        const legW = 198;
        const legH = 120;
        ctx.fillStyle = "#7fe8c6";
        ctx.fillRect(legX, legY, legW, legH);
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 1;
        ctx.strokeRect(legX, legY, legW, legH);

        ctx.fillStyle = "#000000";
        ctx.font = "bold 15px Arial, sans-serif";
        ctx.textAlign = "left";
        ctx.fillText("Legend", legX + 10, legY + 20);

        // Legend 1: Green Triangle Vertices
        ctx.beginPath();
        ctx.moveTo(legX + 22, legY + 34);
        ctx.lineTo(legX + 27, legY + 43);
        ctx.lineTo(legX + 17, legY + 43);
        ctx.closePath();
        ctx.fillStyle = "#22c55e"; ctx.fill();
        ctx.strokeStyle = "#000000"; ctx.lineWidth = 0.8; ctx.stroke();
        ctx.fillStyle = "#000000";
        ctx.font = "11px Georgia, 'Times New Roman', serif";
        ctx.fillText("Surveyed GPS Vertices", legX + 40, legY + 42);

        // Legend 2: Monitored Farm Boundary (Crop-Specific Color)
        ctx.fillStyle = cropStyle.fill;
        ctx.fillRect(legX + 10, legY + 53, 24, 13);
        ctx.strokeStyle = "#000000"; ctx.lineWidth = 2;
        ctx.strokeRect(legX + 10, legY + 53, 24, 13);
        ctx.fillStyle = "#000000";
        ctx.fillText(`Monitored ${cropStyle.label}`, legX + 40, legY + 63);

        // Legend 3: Adjacent Cadastre Parcels
        ctx.strokeStyle = "#0e7490"; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.moveTo(legX + 10, legY + 82); ctx.lineTo(legX + 34, legY + 82); ctx.stroke();
        ctx.fillStyle = "#000000";
        ctx.fillText("Cadastre Parcels", legX + 40, legY + 85);

        // Legend 4: District Boundaries
        ctx.strokeStyle = "#dc2626"; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(legX + 10, legY + 103); ctx.lineTo(legX + 34, legY + 103); ctx.stroke();
        ctx.fillStyle = "#000000";
        ctx.fillText("Districts Boundaries", legX + 40, legY + 106);

        // Bottom-Right Spatial Reference & Esri Attribution
        const cLat = (minLat + maxLat) / 2;
        const cLng = (minLng + maxLng) / 2;
        const arc = toArc1950Approx(cLat, cLng);
        ctx.fillStyle = "#334155";
        ctx.font = "9.5px Arial, sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(`Esri World Hillshade | WGS84 & Arc 1950 UTM ${arc.zone}S`, padL + mapW - 10, padT + mapH - 10);

        return { dataUrl: canvas.toDataURL("image/png"), arc, cLat, cLng };
    }

    async function downloadMonitoringPDF(parcel, telemetry, caimexExplanation) {
        if (!window.jspdf || !window.jspdf.jsPDF) {
            alert("PDF engine is still loading. Please try again in a moment.");
            return;
        }
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
        const mapData = await renderArcGISMapCanvas(parcel);

        // Formal Header
        doc.setFillColor(10, 17, 31);
        doc.rect(0, 0, 210, 28, "F");
        doc.setTextColor(255, 255, 255);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(14);
        doc.text("AGRISHIELD — CROP MONITORING & UNDERWRITING REPORT", 14, 12);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9.5);
        doc.text("Satellite Remote Sensing, Deep Yield Intelligence & Parametric EcoCash Underwriting | MTN-SPEC", 14, 19);
        doc.text(`Generated: ${new Date().toISOString().slice(0, 19).replace("T", " ")} UTC`, 14, 24);

        // Parcel & Farmer Summary
        doc.setTextColor(15, 23, 42);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("1. PARCEL & FARMER IDENTIFICATION", 14, 38);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        const infoRows = [
            [`Parcel / Farm Name: ${parcel.parcel_name || parcel.parcel_uid || "--"}`, `Crop Monitored: ${parcel.crop_type || "--"}`],
            [`Farmer / Entity: ${parcel.farmer_name || "Master Cadastre Parcel"}`, `District: ${parcel.district || "--"}`],
            [`Title Deed / Ref: ${parcel.title_deed_ref || parcel.grid_ref || "--"}`, `Verified Area: ${parcel.verified_hectares || parcel.area_ha || "--"} ha`],
            [`WGS84 Centroid: ${mapData.cLat.toFixed(5)}, ${mapData.cLng.toFixed(5)}`, `Arc 1950 UTM ${mapData.arc.zone}S: E ${mapData.arc.easting}m, N ${mapData.arc.northing}m`]
        ];
        infoRows.forEach((r, idx) => {
            doc.text(r[0], 14, 45 + idx * 6);
            doc.text(r[1], 112, 45 + idx * 6);
        });

        // Embedded ArcGIS-Standard Map Frame
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("2. CARTOGRAPHIC PARCEL MAP (ARCGIS STANDARD LAYOUT)", 14, 74);
        doc.addImage(mapData.dataUrl, "PNG", 14, 78, 182, 102);

        // Biophysical & Credit Score Table
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("3. REMOTE SENSING TELEMETRY & DYNAMIC CREDIT ASSESSMENT", 14, 190);

        doc.setFont("helvetica", "normal");
        doc.setFontSize(10);
        const sar = telemetry.sar || {};
        const hyp = telemetry.hyperspectral || {};
        const nrt = telemetry.daily_nrt || {};
        const metrics = [
            [`NDVI: ${telemetry.ndvi ?? "--"} | NDRE: ${telemetry.ndre ?? "--"}`, `Agronomic Credit Score: ${parcel.agronomic_score ?? "--"} / 100`],
            [`NDWI: ${telemetry.ndwi ?? "--"} | VCI: ${telemetry.vci ?? "--"}%`, `Predicted Yield: ${parcel.predicted_yield_t_ha ?? "--"} t/ha`],
            [`SAR: RVI ${sar.rvi ?? "--"} | VH/VV ${sar.vh_vv_ratio_db ?? "--"} dB`, `Unlocked Loan Tranche: Tranche ${parcel.unlocked_tranche ?? "--"}`],
            [`Hyperspectral: NDMI ${hyp.ndmi ?? "--"} | PSRI ${hyp.psri ?? "--"}`, `Approved Credit Limit: $${parcel.credit_limit_usd ?? "--"} USD`],
            [`Daily NRT: VPD ${nrt.vpd_kpa ?? "--"} kPa | GDD ${nrt.daily_gdd ?? "--"}`, `7d Water Balance: ${nrt.water_balance_7d_mm ?? "--"} mm`]
        ];
        metrics.forEach((m, idx) => {
            doc.text(m[0], 14, 197 + idx * 5.2);
            doc.text(m[1], 112, 197 + idx * 5.2);
        });

        // Section 4: CAIMEX Open-Weight AI Explanation
        doc.setFont("helvetica", "bold");
        doc.setFontSize(11);
        doc.text("4. CAIMEX OPEN-WEIGHT AI ANALYSIS & EXPLANATION", 14, 228);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9.5);
        const aiText = (caimexExplanation && String(caimexExplanation).trim())
            ? String(caimexExplanation).trim()
            : "Run CAIMEX Prompt in the CAIMEX AI tab to include live open-weight AI commentary in this report.";
        const wrapped = doc.splitTextToSize(aiText, 182);
        let yPos = 235;
        wrapped.forEach(line => {
            if (yPos > 266) {
                doc.addPage();
                yPos = 20;
            }
            doc.text(line, 14, yPos);
            yPos += 4.8;
        });

        // Footer
        doc.setDrawColor(200, 210, 220);
        doc.line(14, 272, 196, 272);
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text("AgriShield GeoAI Platform (agrishield.co.zw) | MTN-SPEC (Pvt) Ltd | Spatial Reference: WGS84 / Arc 1950", 14, 278);

        const safeName = String(parcel.parcel_name || parcel.parcel_uid || "Parcel").replace(/[^a-zA-Z0-9_-]/g, "_");
        doc.save(`AgriShield_Monitoring_Report_${safeName}.pdf`);
    }

    async function shareMonitoringByEmail(parcel, telemetry, apiFetchFn) {
        const recipient = window.prompt("Enter recipient email address to send the monitoring report:");
        if (!recipient || !recipient.trim()) return;

        const name = parcel.parcel_name || parcel.parcel_uid || "Monitored Parcel";
        const subject = `AgriShield Crop Monitoring Report: ${name} (${parcel.crop_type || "Cash Crop"})`;
        const body = [
            `AgriShield Crop Monitoring & Underwriting Report`,
            `------------------------------------------------`,
            `Parcel: ${name}`,
            `Farmer: ${parcel.farmer_name || "Registered Cadastre"}`,
            `Crop Monitored: ${parcel.crop_type || "--"}`,
            `Verified Area: ${parcel.verified_hectares || parcel.area_ha || "--"} ha`,
            `District: ${parcel.district || "--"}`,
            ``,
            `Remote Sensing Telemetry:`,
            `- NDVI: ${telemetry.ndvi ?? "--"} | NDRE: ${telemetry.ndre ?? "--"}`,
            `- NDWI: ${telemetry.ndwi ?? "--"} | VCI: ${telemetry.vci ?? "--"}%`,
            ``,
            `Dynamic Credit & Yield Assessment:`,
            `- Agronomic Credit Score: ${parcel.agronomic_score ?? "--"} / 100`,
            `- Predicted Yield: ${parcel.predicted_yield_t_ha ?? "--"} t/ha`,
            `- Unlocked Tranche: Tranche ${parcel.unlocked_tranche ?? "--"}`,
            `- Credit Limit: $${parcel.credit_limit_usd ?? "--"} USD`,
            ``,
            `Generated via AgriShield (https://agrishield.co.zw)`
        ].join("\n");

        // Try backend SMTP email endpoint first if available, else open mailto client
        if (typeof apiFetchFn === "function") {
            try {
                const res = await apiFetchFn("/api/agrishield/report/email", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ recipient_email: recipient.trim(), subject, body })
                });
                if (res && res.sent) {
                    alert(`Monitoring report emailed directly to ${recipient.trim()}.`);
                    return;
                }
            } catch (e) {}
        }

        window.location.href = `mailto:${encodeURIComponent(recipient.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    }

    window.AgriShieldReport = {
        downloadPDF: downloadMonitoringPDF,
        shareEmail: shareMonitoringByEmail
    };
})();
