BEGIN;
CREATE TABLE facility_closures (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 facility_id uuid NOT NULL REFERENCES facilities(id),
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 120)
);
REVOKE ALL ON facility_closures FROM PUBLIC,parkin_api;
CREATE OR REPLACE FUNCTION facility_open(p_facility uuid,p_start timestamptz,p_end timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT p_facility IS NULL OR (EXISTS(
 SELECT 1 FROM public.facility_hours h
 WHERE h.facility_id=p_facility AND h.weekday=extract(isodow FROM p_start AT TIME ZONE 'Asia/Kolkata')
 AND p_start AT TIME ZONE 'Asia/Kolkata'>=date_trunc('day',p_start AT TIME ZONE 'Asia/Kolkata')+make_interval(mins=>h.opens_minute)
 AND p_end AT TIME ZONE 'Asia/Kolkata'<=date_trunc('day',p_start AT TIME ZONE 'Asia/Kolkata')+make_interval(mins=>h.closes_minute)) AND NOT EXISTS(SELECT 1 FROM public.facility_closures c WHERE c.facility_id=p_facility AND tstzrange(c.starts_at,c.ends_at,'[)') && tstzrange(p_start,p_end,'[)')))
$$;

CREATE FUNCTION owner_add_closure(p_owner uuid,p_facility uuid,p_start timestamptz,p_end timestamptz,p_reason text) RETURNS facility_closures
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE c public.facility_closures;
BEGIN
 PERFORM 1 FROM public.facilities WHERE id=p_facility AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND OR p_start<clock_timestamp() OR p_end<=p_start THEN RAISE EXCEPTION 'Closure unavailable' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.bookings b JOIN public.parking_spots s ON s.id=b.spot_id WHERE s.facility_id=p_facility AND b.status='reserved' AND (b.hold_expires_at IS NULL OR b.hold_expires_at>clock_timestamp()) AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,p_end,'[)')) THEN RAISE EXCEPTION 'Closure conflicts with reservation' USING ERRCODE='22023'; END IF;
 INSERT INTO public.facility_closures(facility_id,starts_at,ends_at,reason) VALUES(p_facility,p_start,p_end,p_reason) RETURNING * INTO c;
 RETURN c;
END $$;
CREATE OR REPLACE FUNCTION owner_set_hours(p_owner uuid,p_facility uuid,p_day integer,p_open integer,p_close integer) RETURNS facility_hours
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE h public.facility_hours;
BEGIN
 PERFORM 1 FROM public.facilities WHERE id=p_facility AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Facility unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO public.facility_hours VALUES(p_facility,p_day,p_open,p_close)
 ON CONFLICT(facility_id,weekday) DO UPDATE SET opens_minute=excluded.opens_minute,closes_minute=excluded.closes_minute RETURNING * INTO h;
 IF EXISTS(SELECT 1 FROM public.bookings b JOIN public.parking_spots s ON s.id=b.spot_id WHERE s.facility_id=p_facility AND b.status='reserved' AND b.ends_at>clock_timestamp() AND (b.hold_expires_at IS NULL OR b.hold_expires_at>clock_timestamp()) AND NOT public.facility_open(p_facility,b.starts_at,b.ends_at)) THEN RAISE EXCEPTION 'Schedule conflicts with reservation' USING ERRCODE='22023'; END IF;
 RETURN h;
END $$;
REVOKE ALL ON FUNCTION owner_add_closure(uuid,uuid,timestamptz,timestamptz,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_add_closure(uuid,uuid,timestamptz,timestamptz,text) TO parkin_api;
COMMIT;
