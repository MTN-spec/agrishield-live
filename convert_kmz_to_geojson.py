"""
Extracts all polygon farm boundaries from farm boundaries.kmz into clean WGS84 GeoJSON.
"""
import json
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

KMZ_PATH = Path(r"C:\Users\MTN\OneDrive\Desktop\MTN\ZITF - Project\ZITF - ZB hackathon\Farm Boundaries\farm boundaries.kmz")
OUT_PATH = Path(__file__).resolve().parent / "data" / "farm_boundaries.geojson"


def parse_coords(coord_text: str):
    ring = []
    for token in coord_text.strip().split():
        parts = token.split(",")
        if len(parts) >= 2:
            lng, lat = float(parts[0]), float(parts[1])
            ring.append([lng, lat])
    if ring and ring[0] != ring[-1]:
        ring.append(ring[0])
    return ring


def main():
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(KMZ_PATH) as z:
        kml_name = [n for n in z.namelist() if n.endswith(".kml")][0]
        root = ET.fromstring(z.read(kml_name))

    ns = {"k": "http://www.opengis.net/kml/2.2"}
    placemarks = root.findall(".//k:Placemark", ns) or root.findall(".//Placemark")

    features = []
    for idx, pm in enumerate(placemarks, start=1):
        raw_name = (pm.findtext("k:name", "", ns) or pm.findtext("name", "")).strip()
        parcel_name = raw_name if raw_name and raw_name != "Untitled Polygon" else f"Parcel-{idx:03d}"

        coord_el = pm.find(".//k:Polygon//k:coordinates", ns)
        if coord_el is None:
            coord_el = pm.find(".//Polygon//coordinates")
        if coord_el is None or not coord_el.text:
            continue

        ring = parse_coords(coord_el.text)
        if len(ring) < 4:
            continue

        features.append({
            "type": "Feature",
            "properties": {
                "parcel_code": f"ZIM-PARCEL-{idx:03d}",
                "parcel_name": parcel_name,
                "source_kmz": KMZ_PATH.name,
            },
            "geometry": {
                "type": "Polygon",
                "coordinates": [ring],
            },
        })

    fc = {"type": "FeatureCollection", "features": features}
    OUT_PATH.write_text(json.dumps(fc, indent=2), encoding="utf-8")
    lats = [pt[1] for f in features for pt in f["geometry"]["coordinates"][0]]
    lngs = [pt[0] for f in features for pt in f["geometry"]["coordinates"][0]]
    print(f"Extracted {len(features)} polygons to {OUT_PATH}")
    print(f"Lat range: {min(lats):.5f} to {max(lats):.5f} | Lng range: {min(lngs):.5f} to {max(lngs):.5f}")


if __name__ == "__main__":
    main()
