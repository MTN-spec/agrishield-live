-- ============================================================================
-- AGRISHIELD — ECONET E-NOVATE HACKATHON 2026 (SMEs TRACK)
-- PostgreSQL 15+ / PostGIS 3+ Production Schema (Zero Dummy Data)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. FARMERS (Title-Deed Holders & Contract Outgrowers)
CREATE TABLE IF NOT EXISTS agrishield_farmers (
    farmer_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    full_name VARCHAR(150) NOT NULL,
    national_id VARCHAR(64) UNIQUE NOT NULL,
    ecocash_msisdn VARCHAR(32) NOT NULL,
    title_deed_ref VARCHAR(100) NOT NULL,
    district VARCHAR(100) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 2. VERIFIED FARM PARCELS (PostGIS Polygons, Anti-Ghost-Hectarage)
CREATE TABLE IF NOT EXISTS agrishield_parcels (
    parcel_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    farmer_id UUID NOT NULL REFERENCES agrishield_farmers(farmer_id) ON DELETE CASCADE,
    parcel_name VARCHAR(150) NOT NULL,
    crop_type VARCHAR(64) NOT NULL,
    declared_hectares NUMERIC(10, 4) NOT NULL,
    verified_hectares NUMERIC(10, 4) NOT NULL,
    boundary_ratio NUMERIC(6, 4) NOT NULL,
    geom GEOMETRY(Geometry, 4326) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agri_parcels_geom ON agrishield_parcels USING GIST (geom);

-- 3. SPECTRAL & DRONE OBSERVATIONS (Sentinel-2 + DJI Mavic 3)
CREATE TABLE IF NOT EXISTS agrishield_observations (
    obs_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id UUID NOT NULL REFERENCES agrishield_parcels(parcel_id) ON DELETE CASCADE,
    source VARCHAR(32) NOT NULL DEFAULT 'Sentinel-2',
    ndvi NUMERIC(6, 4) NOT NULL,
    ndre NUMERIC(6, 4) NOT NULL,
    ndwi NUMERIC(6, 4) NOT NULL,
    vci NUMERIC(6, 2) NOT NULL,
    canopy_cover_pct NUMERIC(6, 2),
    cloud_pct NUMERIC(5, 2) DEFAULT 0.0,
    observed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agri_obs_parcel ON agrishield_observations (parcel_id, observed_at DESC);

-- 4. DYNAMIC AGRONOMIC CREDIT SCORE & PROGRESSIVE TRANCHE LEDGER
CREATE TABLE IF NOT EXISTS agrishield_credit_ledger (
    score_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id UUID NOT NULL REFERENCES agrishield_parcels(parcel_id) ON DELETE CASCADE,
    agronomic_score NUMERIC(5, 2) NOT NULL,
    predicted_yield_t_ha NUMERIC(6, 2) NOT NULL,
    unlocked_tranche INTEGER NOT NULL,
    credit_limit_usd NUMERIC(10, 2) NOT NULL,
    disbursed_usd NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    ecocash_tx_ref VARCHAR(64),
    caimex_explanation TEXT,
    computed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agri_credit_parcel ON agrishield_credit_ledger (parcel_id, computed_at DESC);

-- 5. PARAMETRIC DROUGHT INSURANCE PAYOUTS (EcoCash Settlement)
CREATE TABLE IF NOT EXISTS agrishield_parametric_payouts (
    payout_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id UUID NOT NULL REFERENCES agrishield_parcels(parcel_id) ON DELETE CASCADE,
    trigger_vci NUMERIC(6, 2) NOT NULL,
    trigger_ndwi NUMERIC(6, 4) NOT NULL,
    severity_pct NUMERIC(5, 2) NOT NULL,
    payout_usd NUMERIC(10, 2) NOT NULL,
    ecocash_msisdn VARCHAR(32) NOT NULL,
    ecocash_ref VARCHAR(64) NOT NULL,
    caimex_audit TEXT,
    status VARCHAR(32) NOT NULL DEFAULT 'SETTLED',
    triggered_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 6. DJI MAVIC 3 DRONE INSPECTIONS (EXIF GPS + VARI / ExG)
CREATE TABLE IF NOT EXISTS agrishield_drone_inspections (
    inspection_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id UUID NOT NULL REFERENCES agrishield_parcels(parcel_id) ON DELETE CASCADE,
    filename VARCHAR(255) NOT NULL,
    gps_lat NUMERIC(9, 6),
    gps_lng NUMERIC(9, 6),
    within_parcel BOOLEAN DEFAULT FALSE,
    vari_mean NUMERIC(6, 4) NOT NULL,
    exg_mean NUMERIC(6, 4) NOT NULL,
    canopy_cover_pct NUMERIC(6, 2) NOT NULL,
    inspected_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 7. CAIMEX PROMPT & RESPONSIBLE AI AUDIT LOGS
CREATE TABLE IF NOT EXISTS agrishield_caimex_logs (
    log_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id UUID REFERENCES agrishield_parcels(parcel_id) ON DELETE SET NULL,
    task_type VARCHAR(64) NOT NULL,
    model_name VARCHAR(128) NOT NULL,
    prompt_text TEXT NOT NULL,
    response_text TEXT NOT NULL,
    safety_status VARCHAR(64) NOT NULL DEFAULT 'VERIFIED_DUAL_INDEX',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- 8. SURVEYED LAND PARCELS & FARM BOUNDARIES (1,503 Master Land Parcels)
CREATE TABLE IF NOT EXISTS agrishield_land_parcels (
    parcel_uid VARCHAR(64) PRIMARY KEY,
    grid_ref VARCHAR(64),
    area_ha NUMERIC(12, 4) NOT NULL,
    perim_m NUMERIC(12, 2),
    season VARCHAR(32),
    crop_type VARCHAR(64),
    conf_pct NUMERIC(6, 2),
    status VARCHAR(32),
    centroid_lat NUMERIC(9, 6) NOT NULL,
    centroid_lng NUMERIC(9, 6) NOT NULL,
    geom GEOMETRY(Geometry, 4326) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agri_land_parcels_geom ON agrishield_land_parcels USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_agri_land_parcels_grid ON agrishield_land_parcels (grid_ref);

-- 9. ZIMBABWE NATIONAL LAND PARCELS (19,348 Farms Cadastre)
CREATE TABLE IF NOT EXISTS agrishield_zimbabwe_farms (
    row_id INTEGER PRIMARY KEY,
    farm_name VARCHAR(200),
    name_cfu VARCHAR(200),
    map_sheet VARCHAR(150),
    province VARCHAR(100),
    district VARCHAR(100),
    status VARCHAR(64),
    area_ha NUMERIC(14, 4),
    geom GEOMETRY(Geometry, 4326) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_agri_zim_farms_geom ON agrishield_zimbabwe_farms USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_agri_zim_farms_dist ON agrishield_zimbabwe_farms (district, province);
