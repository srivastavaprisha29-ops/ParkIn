BEGIN;
CREATE FUNCTION facility_open(p_facility uuid,p_start timestamptz,p_end timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT p_facility IS NULL OR EXISTS(
 SELECT 1 FROM public.facility_hours h
 WHERE h.facility_id=p_facility AND h.weekday=extract(isodow FROM p_start AT TIME ZONE 'Asia/Kolkata')
 AND p_start AT TIME ZONE 'Asia/Kolkata'>=date_trunc('day',p_start AT TIME ZONE 'Asia/Kolkata')+make_interval(mins=>h.opens_minute)
 AND p_end AT TIME ZONE 'Asia/Kolkata'<=date_trunc('day',p_start AT TIME ZONE 'Asia/Kolkata')+make_interval(mins=>h.closes_minute))
$$;
CREATE FUNCTION enforce_booking_schedule() RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE fid uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
 IF NEW.starts_at=OLD.starts_at AND NEW.ends_at=OLD.ends_at AND NEW.spot_id=OLD.spot_id THEN RETURN NEW; END IF;
 END IF;
 SELECT facility_id INTO fid FROM public.parking_spots WHERE id=NEW.spot_id FOR SHARE;
 IF fid IS NOT NULL THEN
 PERFORM 1 FROM public.facilities WHERE id=fid FOR SHARE;
 IF NOT public.facility_open(fid,NEW.starts_at,NEW.ends_at) THEN RAISE EXCEPTION 'Outside operating hours' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER enforce_schedule BEFORE INSERT OR UPDATE OF starts_at,ends_at,spot_id ON bookings FOR EACH ROW EXECUTE FUNCTION enforce_booking_schedule();
CREATE OR REPLACE FUNCTION api_available(p_start timestamptz,p_hours integer)
RETURNS TABLE(id uuid,name text,area text,vehicle text,hourly_rate_paise integer,total_paise integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.name,s.area,s.vehicle,s.hourly_rate_paise,s.hourly_rate_paise*p_hours
 FROM public.parking_spots s WHERE s.active AND p_hours BETWEEN 1 AND 4 AND p_start>now()
 AND public.facility_open(s.facility_id,p_start,p_start+make_interval(hours=>p_hours))
 AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.spot_id=s.id AND b.status='reserved'
 AND (b.hold_expires_at IS NULL OR b.hold_expires_at>now())
 AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,p_start+make_interval(hours=>p_hours),'[)'))
 ORDER BY s.id LIMIT 100
$$;
REVOKE ALL ON FUNCTION facility_open(uuid,timestamptz,timestamptz),enforce_booking_schedule() FROM PUBLIC;
COMMIT;
