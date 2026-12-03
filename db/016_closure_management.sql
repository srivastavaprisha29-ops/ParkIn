BEGIN;
CREATE FUNCTION owner_closures(p_owner uuid,p_facility uuid) RETURNS SETOF facility_closures
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT c.* FROM public.facility_closures c JOIN public.facilities f ON f.id=c.facility_id WHERE f.owner_id=p_owner AND f.id=p_facility ORDER BY c.starts_at DESC,c.id LIMIT 100
$$;
CREATE FUNCTION owner_remove_closure(p_owner uuid,p_facility uuid,p_closure uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.facilities WHERE id=p_facility AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Facility unavailable' USING ERRCODE='22023'; END IF;
 DELETE FROM public.facility_closures WHERE id=p_closure AND facility_id=p_facility AND starts_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Future closure unavailable' USING ERRCODE='22023'; END IF;
 RETURN true;
END $$;
CREATE FUNCTION owner_close_day(p_owner uuid,p_facility uuid,p_day integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.facilities WHERE id=p_facility AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND OR p_day NOT BETWEEN 1 AND 7 THEN RAISE EXCEPTION 'Schedule unavailable' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.bookings b JOIN public.parking_spots s ON s.id=b.spot_id WHERE s.facility_id=p_facility AND b.status='reserved' AND b.ends_at>clock_timestamp() AND (b.hold_expires_at IS NULL OR b.hold_expires_at>clock_timestamp()) AND extract(isodow FROM b.starts_at AT TIME ZONE 'Asia/Kolkata')=p_day) THEN RAISE EXCEPTION 'Schedule conflicts with reservation' USING ERRCODE='22023'; END IF;
 DELETE FROM public.facility_hours WHERE facility_id=p_facility AND weekday=p_day;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION owner_assign_spot(p_owner uuid,p_spot uuid,p_facility uuid) RETURNS parking_spots
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE s public.parking_spots;
BEGIN
 SELECT * INTO s FROM public.parking_spots WHERE id=p_spot AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Spot unavailable' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.facilities WHERE id=p_facility AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Facility unavailable' USING ERRCODE='22023'; END IF;
 IF s.facility_id IS DISTINCT FROM p_facility AND EXISTS(SELECT 1 FROM public.bookings b WHERE b.spot_id=p_spot AND b.status='reserved' AND b.ends_at>clock_timestamp() AND (b.hold_expires_at IS NULL OR b.hold_expires_at>clock_timestamp())) THEN RAISE EXCEPTION 'Spot has existing reservations' USING ERRCODE='22023'; END IF;
 UPDATE public.parking_spots SET facility_id=p_facility WHERE id=p_spot RETURNING * INTO s;
 RETURN s;
END $$;
REVOKE ALL ON FUNCTION owner_closures(uuid,uuid),owner_remove_closure(uuid,uuid,uuid),owner_close_day(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_closures(uuid,uuid),owner_remove_closure(uuid,uuid,uuid),owner_close_day(uuid,uuid,integer) TO parkin_api;
COMMIT;
