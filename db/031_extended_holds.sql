BEGIN;
ALTER TABLE public.bookings ADD COLUMN duration_unit text NOT NULL DEFAULT 'hour', ADD COLUMN duration_count integer, ADD COLUMN extended_rate_snapshot integer;
ALTER TABLE public.bookings DROP CONSTRAINT bookings_check;
ALTER TABLE public.bookings ADD CONSTRAINT booking_duration_valid CHECK(
(duration_unit='hour' AND duration_count IS NULL AND extended_rate_snapshot IS NULL AND ends_at-starts_at IN (interval '1 hour',interval '2 hours',interval '3 hours',interval '4 hours'))
OR (duration_unit IN ('day','month') AND duration_count IS NOT NULL AND extended_rate_snapshot IS NOT NULL AND extended_rate_snapshot BETWEEN 0 AND 100000000 AND total_paise=extended_rate_snapshot*duration_count AND
((duration_unit='day' AND duration_count BETWEEN 1 AND 30 AND ends_at=starts_at+make_interval(hours=>24*duration_count)) OR
(duration_unit='month' AND duration_count BETWEEN 1 AND 3 AND ends_at=((starts_at AT TIME ZONE 'Asia/Kolkata')+make_interval(months=>duration_count)) AT TIME ZONE 'Asia/Kolkata'))));
CREATE OR REPLACE FUNCTION public.capture_booking_rate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.duration_unit='hour' THEN NEW.hourly_rate_snapshot:=NEW.total_paise/(extract(epoch FROM NEW.ends_at-NEW.starts_at)/3600)::integer;
 ELSE NEW.hourly_rate_snapshot:=0; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.facility_open(p_facility uuid,p_start timestamptz,p_end timestamptz) RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT p_facility IS NULL OR (p_end>p_start AND p_end-p_start<=interval '93 days' AND NOT EXISTS(
 SELECT 1 FROM generate_series(date_trunc('day',p_start AT TIME ZONE 'Asia/Kolkata'),date_trunc('day',(p_end-interval '1 microsecond') AT TIME ZONE 'Asia/Kolkata'),interval '1 day') AS d(day)
 WHERE NOT EXISTS(SELECT 1 FROM public.facility_hours h WHERE h.facility_id=p_facility AND h.weekday=extract(isodow FROM d.day)
 AND greatest(p_start AT TIME ZONE 'Asia/Kolkata',d.day)>=d.day+make_interval(mins=>h.opens_minute)
 AND least(p_end AT TIME ZONE 'Asia/Kolkata',d.day+interval '1 day')<=d.day+make_interval(mins=>h.closes_minute)))
 AND NOT EXISTS(SELECT 1 FROM public.facility_closures c WHERE c.facility_id=p_facility AND tstzrange(c.starts_at,c.ends_at,'[)') && tstzrange(p_start,p_end,'[)')))
$$;
CREATE TABLE public.extended_hold_requests(driver_id uuid NOT NULL,request_key uuid NOT NULL,spot_id uuid NOT NULL,starts_at timestamptz NOT NULL,unit text NOT NULL,count integer NOT NULL,booking_id uuid REFERENCES public.bookings(id),PRIMARY KEY(driver_id,request_key));
REVOKE ALL ON public.extended_hold_requests FROM PUBLIC,parkin_api;
CREATE FUNCTION public.create_extended_hold(p_spot uuid,p_driver uuid,p_start timestamptz,p_unit text,p_count integer,p_key uuid) RETURNS public.bookings LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE req public.extended_hold_requests; b public.bookings; q jsonb;
BEGIN
 INSERT INTO public.extended_hold_requests(driver_id,request_key,spot_id,starts_at,unit,count) VALUES(p_driver,p_key,p_spot,p_start,p_unit,p_count) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT req FROM public.extended_hold_requests WHERE driver_id=p_driver AND request_key=p_key FOR UPDATE;
 IF (req.spot_id,req.starts_at,req.unit,req.count) IS DISTINCT FROM (p_spot,p_start,p_unit,p_count) THEN RAISE EXCEPTION 'Key mismatch' USING ERRCODE='22023'; END IF;
 IF req.booking_id IS NOT NULL THEN SELECT * INTO STRICT b FROM public.bookings WHERE id=req.booking_id; RETURN b; END IF;
 PERFORM 1 FROM public.parking_spots WHERE id=p_spot FOR SHARE;
 q:=public.extended_quote(p_spot,p_start,p_unit,p_count);
 INSERT INTO public.bookings(spot_id,driver_id,starts_at,ends_at,total_paise,duration_unit,duration_count,extended_rate_snapshot,hold_expires_at)
 VALUES(p_spot,p_driver,p_start,(q->>'ends_at')::timestamptz,(q->>'total_paise')::integer,p_unit,p_count,(q->>'unit_rate_paise')::integer,least(clock_timestamp()+interval '5 minutes',p_start)) RETURNING * INTO b;
 UPDATE public.extended_hold_requests SET booking_id=b.id WHERE driver_id=p_driver AND request_key=p_key;
 RETURN b;
END $$;
REVOKE ALL ON FUNCTION public.create_extended_hold(uuid,uuid,timestamptz,text,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_extended_hold(uuid,uuid,timestamptz,text,integer,uuid) TO parkin_api;
COMMIT;
