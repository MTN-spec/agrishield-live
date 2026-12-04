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

    function renderArcGISMapCanvas(parcel) {
        const canvas = document.createElement("canvas");
        canvas.width = 1000;
        canvas.height = 560;
        const ctx = canvas.getContext("2d");

        // Map sheet background
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const padL = 78, padR = 230, padT = 46, padB = 56;
        const mapW = canvas.width - padL - padR;
        const mapH = canvas.height - padT - padB;

        // Data frame fill (dark earth imagery tone for crisp vector contrast)
        ctx.fillStyle = "#0b1524";
        ctx.fillRect(padL, padT, mapW, mapH);

        const ring = extractOuterRing(parcel.geometry);
        let minLng = 30.9, maxLng = 31.1, minLat = -17.9, maxLat = -17.7;
        if (ring.length >= 3) {
            const lngs = ring.map(pt => pt[0]);
            const lats = ring.map(pt => pt[1]);
            const rawMinLng = Math.min(...lngs), rawMaxLng = Math.max(...lngs);
            const rawMinLat = Math.min(...lats), rawMaxLat = Math.max(...lats);
            const dx = Math.max(0.002, (rawMaxLng - rawMinLng) * 0.28);
            const dy = Math.max(0.002, (rawMaxLat - rawMinLat) * 0.28);
            minLng = rawMinLng - dx; maxLng = rawMaxLng + dx;
            minLat = rawMinLat - dy; maxLat = rawMaxLat + dy;
        }

        const project = (lng, lat) => {
            const x = padL + ((lng - minLng) / (maxLng - minLng)) * mapW;
            const y = padT + mapH - ((lat - minLat) / (maxLat - minLat)) * mapH;
            return [x, y];
        };

        // Graticule grid lines & coordinate ticks (ArcGIS Standard)
        ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
        ctx.lineWidth = 1;
        ctx.fillStyle = "#334155";
        ctx.font = "11px Arial, sans-serif";
        const steps = 4;
        for (let i = 0; i <= steps; i++) {
            const gx = padL + (mapW * i) / steps;
            const lonVal = minLng + ((maxLng - minLng) * i) / steps;
            ctx.beginPath(); ctx.moveTo(gx, padT); ctx.lineTo(gx, padT + mapH); ctx.stroke();
            ctx.textAlign = "center";
            ctx.fillText(`${lonVal.toFixed(4)}°E`, gx, padT + mapH + 18);
            ctx.fillText(`${lonVal.toFixed(4)}°E`, gx, padT - 10);

            const gy = padT + (mapH * i) / steps;
            const latVal = maxLat - ((maxLat - minLat) * i) / steps;
            ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(padL + mapW, gy); ctx.stroke();
            ctx.textAlign = "right";
            ctx.fillText(`${Math.abs(latVal).toFixed(4)}°S`, padL - 8, gy + 4);
        }

        // Draw farm polygon
        if (ring.length >= 3) {
            ctx.beginPath();
            ring.forEach((pt, idx) => {
                const [px, py] = project(pt[0], pt[1]);
                if (idx === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            });
            ctx.closePath();
            ctx.fillStyle = "rgba(16, 185, 129, 0.28)";
            ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = "#fbbf24";
            ctx.stroke();

            // Vertex markers
            ctx.fillStyle = "#ffffff";
            ring.slice(0, -1).forEach(pt => {
                const [px, py] = project(pt[0], pt[1]);
                ctx.beginPath(); ctx.arc(px, py, 3, 0, Math.PI * 2); ctx.fill();
            });
        }

        // Map frame neatline
        ctx.strokeStyle = "#0f172a";
        ctx.lineWidth = 2;
        ctx.strokeRect(padL, padT, mapW, mapH);

        // North Arrow (Top-Right inside map frame)
        const nx = padL + mapW - 34;
        const ny = padT + 42;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(nx, ny - 22);
        ctx.lineTo(nx + 10, ny + 8);
        ctx.lineTo(nx, ny + 2);
        ctx.lineTo(nx - 10, ny + 8);
        ctx.closePath();
        ctx.fill();
        ctx.font = "bold 12px Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("N", nx, ny - 26);

        // Dynamic Metric Scale Bar (Bottom-Left inside map frame)
        const midLat = (minLat + maxLat) / 2;
        const frameMeters = haversineMeters(midLat, minLng, midLat, maxLng);
        const targetMeters = frameMeters * 0.25;
        const niceSteps = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
        const barMeters = niceSteps.reduce((prev, cur) => (Math.abs(cur - targetMeters) < Math.abs(prev - targetMeters) ? cur : prev), 500);
        const barPx = Math.max(40, Math.min(200, (barMeters / frameMeters) * mapW));
        const sx = padL + 18;
        const sy = padT + mapH - 22;
        ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
        ctx.fillRect(sx - 6, sy - 18, barPx + 24, 28);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(sx, sy, barPx / 2, 5);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1;
        ctx.strokeRect(sx + barPx / 2, sy, barPx / 2, 5);
        ctx.font = "bold 10px Arial, sans-serif";
        ctx.textAlign = "left";
        ctx.fillText(barMeters >= 1000 ? `${(barMeters / 1000).toFixed(1)} km` : `${barMeters} m`, sx, sy - 5);

        // Right-hand ArcGIS Legend & CRS Sidebar
        const lx = padL + mapW + 16;
        ctx.fillStyle = "#0f172a";
        ctx.font = "bold 13px Arial, sans-serif";
        ctx.textAlign = "left";
        ctx.fillText("LEGEND & CRS", lx, padT + 16);

        // Legend item 1
        ctx.fillStyle = "rgba(16, 185, 129, 0.35)";
        ctx.fillRect(lx, padT + 30, 22, 14);
        ctx.strokeStyle = "#fbbf24";
        ctx.lineWidth = 2;
        ctx.strokeRect(lx, padT + 30, 22, 14);
        ctx.fillStyle = "#1e293b";
        ctx.font = "11px Arial, sans-serif";
        ctx.fillText("Monitored Parcel", lx + 30, padT + 41);

        // Legend item 2
        ctx.fillStyle = "#0b1524";
        ctx.beginPath(); ctx.arc(lx + 11, padT + 62, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#1e293b";
        ctx.fillText("Surveyed Vertices", lx + 30, padT + 66);

        const cLat = (minLat + maxLat) / 2;
        const cLng = (minLng + maxLng) / 2;
        const arc = toArc1950Approx(cLat, cLng);
        const crsLines = [
            "SPATIAL REFERENCE:",
            "Geo: WGS 84 (EPSG:4326)",
            `Proj: Arc 1950 UTM ${arc.zone}S`,
            `Centroid Lat: ${cLat.toFixed(5)}`,
            `Centroid Lng: ${cLng.toFixed(5)}`,
            `Easting: ${arc.easting} m`,
            `Northing: ${arc.northing} m`,
            `Verified Area: ${parcel.verified_hectares || parcel.area_ha || "--"} ha`
        ];
        ctx.font = "10.5px Arial, sans-serif";
        crsLines.forEach((line, idx) => {
            ctx.font = idx === 0 ? "bold 10.5px Arial, sans-serif" : "10.5px Arial, sans-serif";
            ctx.fillText(line, lx, padT + 104 + idx * 18);
        });

        // Outer sheet neatline
        ctx.strokeStyle = "#94a3b8";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

        return { dataUrl: canvas.toDataURL("image/png"), arc, cLat, cLng };
    }

    function downloadMonitoringPDF(parcel, telemetry, caimexExplanation) {
        if (!window.jspdf || !window.jspdf.jsPDF) {
            alert("PDF engine is still loading. Please try again in a moment.");
            return;
        }
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
        const mapData = renderArcGISMapCanvas(parcel);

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
        const metrics = [
            [`NDVI (Canopy Vigor): ${telemetry.ndvi ?? "--"}`, `Agronomic Credit Score: ${parcel.agronomic_score ?? "--"} / 100`],
            [`NDRE (Chlorophyll): ${telemetry.ndre ?? "--"}`, `Predicted Yield: ${parcel.predicted_yield_t_ha ?? "--"} t/ha`],
            [`NDWI (Moisture): ${telemetry.ndwi ?? "--"}`, `Unlocked Loan Tranche: Tranche ${parcel.unlocked_tranche ?? "--"}`],
            [`VCI (Drought Index): ${telemetry.vci ?? "--"}%`, `Approved Credit Limit: $${parcel.credit_limit_usd ?? "--"} USD`]
        ];
        metrics.forEach((m, idx) => {
            doc.text(m[0], 14, 198 + idx * 6);
            doc.text(m[1], 112, 198 + idx * 6);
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
