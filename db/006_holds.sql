BEGIN;
ALTER TABLE bookings ADD COLUMN hold_expires_at timestamptz;
-- A held booking occupies the same exclusion constraint as a confirmed booking.
CREATE FUNCTION expire_spot_holds(p_spot uuid) RETURNS void LANGUAGE sql SET search_path TO pg_catalog,public,pg_temp AS $$
 UPDATE public.bookings SET status='cancelled',cancelled_at=clock_timestamp()
 WHERE spot_id=p_spot AND status='reserved' AND hold_expires_at<=clock_timestamp()
$$;
REVOKE ALL ON FUNCTION expire_spot_holds(uuid) FROM PUBLIC;
CREATE FUNCTION clear_expired_before_booking() RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM public.expire_spot_holds(NEW.spot_id);
 RETURN NEW;
END $$;
CREATE TRIGGER clear_expired_holds BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION clear_expired_before_booking();
CREATE FUNCTION create_hold(p_spot uuid,p_driver uuid,p_start timestamptz,p_hours integer,p_key uuid)
RETURNS bookings LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE req public.booking_requests; b public.bookings;
BEGIN
 INSERT INTO public.booking_requests(driver_id,request_key,spot_id,starts_at,hours)
 VALUES(p_driver,p_key,p_spot,p_start,p_hours) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT req FROM public.booking_requests WHERE driver_id=p_driver AND request_key=p_key FOR UPDATE;
 IF req.spot_id IS DISTINCT FROM p_spot OR req.starts_at IS DISTINCT FROM p_start OR req.hours IS DISTINCT FROM p_hours THEN
 RAISE EXCEPTION 'Key mismatch' USING ERRCODE='22023'; END IF;
 IF req.booking_id IS NOT NULL THEN
 SELECT * INTO STRICT b FROM public.bookings WHERE id=req.booking_id;
 RETURN b;
 END IF;
 b:=public.reserve_spot(p_spot,p_driver,p_start,p_hours);
 UPDATE public.bookings SET hold_expires_at=least(clock_timestamp()+interval '5 minutes',p_start) WHERE id=b.id RETURNING * INTO b;
 UPDATE public.booking_requests SET booking_id=b.id WHERE driver_id=p_driver AND request_key=p_key;
 RETURN b;
END $$;
CREATE FUNCTION confirm_hold(p_booking uuid,p_driver uuid) RETURNS bookings
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings;
BEGIN
 UPDATE public.bookings SET hold_expires_at=NULL WHERE id=p_booking AND driver_id=p_driver AND status='reserved'
 AND hold_expires_at>clock_timestamp() RETURNING * INTO b;
 IF NOT FOUND THEN RAISE EXCEPTION 'Hold unavailable' USING ERRCODE='22023'; END IF;
 RETURN b;
END $$;
REVOKE ALL ON FUNCTION create_hold(uuid,uuid,timestamptz,integer,uuid),confirm_hold(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION create_hold(uuid,uuid,timestamptz,integer,uuid),confirm_hold(uuid,uuid) TO parkin_api;
-- Expired holds are ignored in discovery; insertion clears them transactionally.
CREATE OR REPLACE FUNCTION api_available(p_start timestamptz,p_hours integer)
RETURNS TABLE(id uuid,name text,area text,vehicle text,hourly_rate_paise integer,total_paise integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT s.id,s.name,s.area,s.vehicle,s.hourly_rate_paise,s.hourly_rate_paise*p_hours
 FROM public.parking_spots s WHERE s.active AND p_hours BETWEEN 1 AND 4 AND p_start>now()
 AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.spot_id=s.id AND b.status='reserved'
 AND (b.hold_expires_at IS NULL OR b.hold_expires_at>now())
 AND tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_start,p_start+make_interval(hours=>p_hours),'[)'))
 ORDER BY s.id LIMIT 100
$$;
-- Extension is allowed only for confirmed bookings.
CREATE OR REPLACE FUNCTION extend_booking(p_booking uuid,p_driver uuid,p_hours integer)
RETURNS bookings LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE result bookings; spot uuid;
BEGIN
 IF p_hours IS NULL OR p_hours NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION 'Invalid extension' USING ERRCODE='22023'; END IF;
 SELECT spot_id INTO spot FROM public.bookings WHERE id=p_booking AND driver_id=p_driver;
 PERFORM public.expire_spot_holds(spot);
 UPDATE public.bookings SET ends_at=ends_at+make_interval(hours=>p_hours),total_paise=total_paise+hourly_rate_snapshot*p_hours
 WHERE id=p_booking AND driver_id=p_driver AND status='reserved' AND hold_expires_at IS NULL AND ends_at>now()
 AND ends_at-starts_at+make_interval(hours=>p_hours)<=interval '4 hours' RETURNING * INTO result;
 IF NOT FOUND THEN RAISE EXCEPTION 'Extension rejected' USING ERRCODE='22023'; END IF;
 RETURN result;
END $$;
COMMIT;
