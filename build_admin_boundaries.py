"""
Builds clipped Zimbabwe National Boundary, Provinces (10), Districts (91), and Wards (1,961)
as compact GeoJSON + JS bundles for AgriShield (works on both file:// and live web).
"""
import json
from pathlib import Path
import geopandas as gpd

SRC_DIR = Path(__file__).resolve().parent.parent / "mineral-hub" / "data"
OUT_DIR = Path(__file__).resolve().parent / "data"


def round_coords(coords, prec=5):
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], prec), round(coords[1], prec)]
    return [round_coords(c, prec) for c in coords]


def save_dual(gdf: gpd.GeoDataFrame, stem: str, var_name: str, simplify_tol: float = 0.0):
    if simplify_tol > 0:
        gdf = gdf.copy()
        gdf["geometry"] = gdf["geometry"].simplify(simplify_tol, preserve_topology=True)
    fc = json.loads(gdf.to_json())
    for feat in fc["features"]:
        geom = feat.get("geometry")
        if geom and geom.get("coordinates"):
            geom["coordinates"] = round_coords(geom["coordinates"], 5)
    txt = json.dumps(fc, separators=(",", ":"))
    (OUT_DIR / f"{stem}.geojson").write_text(txt, encoding="utf-8")
    (OUT_DIR / f"{stem}.js").write_text(f"window.{var_name} = {txt};\n", encoding="utf-8")
    print(f"Saved {stem}: {len(fc['features'])} features ({len(txt)/1024:.1f} KB)")


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    prov = gpd.read_file(SRC_DIR / "provinces.geojson")
    dist = gpd.read_file(SRC_DIR / "districts.geojson")
    wards = gpd.read_file(SRC_DIR / "wards.geojson")

    # Dissolve provinces into single Zimbabwe National Boundary
    nat = prov.dissolve().reset_index(drop=True)
    nat = nat[["geometry"]].copy()
    nat["COUNTRY"] = "Zimbabwe"
    nat["ADMIN_LEVEL"] = "National Boundary"

    save_dual(nat, "zimbabwe_national_boundary", "AGRISHIELD_ZIM_BOUNDARY", simplify_tol=0.001)
    save_dual(prov[["PROVINCE", "NAME", "PCODE", "AREA_SQKM", "geometry"]], "zimbabwe_provinces", "AGRISHIELD_ZIM_PROVINCES", simplify_tol=0.001)
    save_dual(dist[["DISTRICT", "NAME", "PROVINCE", "PCODE", "AREA_SQKM", "geometry"]], "zimbabwe_districts", "AGRISHIELD_ZIM_DISTRICTS", simplify_tol=0.0008)
    save_dual(wards[["WARD", "NAME", "DISTRICT", "PROVINCE", "PCODE", "AREA_SQKM", "geometry"]], "zimbabwe_wards", "AGRISHIELD_ZIM_WARDS", simplify_tol=0.0005)


if __name__ == "__main__":
    main()
