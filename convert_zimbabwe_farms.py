"""
Converts F:\\MTN - Main Desktop\\Cavendish Lloyd - Tobacco Crop monitoring System\\Farms\\Farms_Geo.shp
(19,348 Zimbabwe National Farms / Land Parcels) into compact WGS84 GeoJSON + JS bundle.
"""
import json
from pathlib import Path
import geopandas as gpd

SHP_PATH = Path(r"F:\MTN - Main Desktop\Cavendish Lloyd - Tobacco Crop monitoring System\Farms\Farms_Geo.shp")
OUT_GEOJSON = Path(__file__).resolve().parent / "data" / "zimbabwe_farms_national.geojson"
OUT_JS = Path(__file__).resolve().parent / "data" / "zimbabwe_farms_national.js"


def round_coords(coords, prec=5):
    if isinstance(coords[0], (int, float)):
        return [round(coords[0], prec), round(coords[1], prec)]
    return [round_coords(c, prec) for c in coords]


def main():
    OUT_GEOJSON.parent.mkdir(parents=True, exist_ok=True)
    gdf = gpd.read_file(SHP_PATH)
    if gdf.crs and gdf.crs.to_epsg() != 4326:
        gdf = gdf.to_crs(epsg=4326)

    keep_cols = ["ROW_ID", "NAME", "NAME_CFU", "MAP_SHEET", "PROVINCE", "DISTRICT", "STATUS", "AREA_HA", "geometry"]
    gdf = gdf[[c for c in keep_cols if c in gdf.columns]].copy()
    gdf["geometry"] = gdf["geometry"].simplify(0.0005, preserve_topology=True)
    gdf = gdf[gdf["geometry"].notnull() & ~gdf["geometry"].is_empty].copy()

    fc = json.loads(gdf.to_json())
    for feat in fc["features"]:
        geom = feat.get("geometry")
        if geom and geom.get("coordinates"):
            geom["coordinates"] = round_coords(geom["coordinates"], 5)

    text = json.dumps(fc, separators=(",", ":"))
    OUT_GEOJSON.write_text(text, encoding="utf-8")
    OUT_JS.write_text("window.AGRISHIELD_ZIM_FARMS = " + text + ";\n", encoding="utf-8")

    mb = OUT_GEOJSON.stat().st_size / (1024 * 1024)
    print(f"Exported {len(fc['features'])} Zimbabwe national farms ({mb:.2f} MB)")


if __name__ == "__main__":
    main()
