BEGIN;
CREATE OR REPLACE FUNCTION owner_close_day(p_owner uuid,p_facility uuid,p_day integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.facilities WHERE id=p_facility AND owner_id=p_owner FOR UPDATE;
 IF NOT FOUND OR p_day IS NULL OR p_day NOT BETWEEN 1 AND 7 THEN RAISE EXCEPTION 'Schedule unavailable' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.bookings b JOIN public.parking_spots s ON s.id=b.spot_id WHERE s.facility_id=p_facility AND b.status='reserved' AND b.ends_at>clock_timestamp() AND (b.hold_expires_at IS NULL OR b.hold_expires_at>clock_timestamp()) AND EXISTS (SELECT 1 FROM generate_series(date_trunc('day',b.starts_at AT TIME ZONE 'Asia/Kolkata'),date_trunc('day',(b.ends_at-interval '1 microsecond') AT TIME ZONE 'Asia/Kolkata'),interval '1 day') AS d(day) WHERE extract(isodow FROM d.day)=p_day)) THEN RAISE EXCEPTION 'Schedule conflicts with reservation' USING ERRCODE='22023'; END IF;
 DELETE FROM public.facility_hours WHERE facility_id=p_facility AND weekday=p_day;
 RETURN true;
END $$;
COMMIT;
