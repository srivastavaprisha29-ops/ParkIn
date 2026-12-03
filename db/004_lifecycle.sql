BEGIN;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS hourly_rate_snapshot integer CHECK(hourly_rate_snapshot>=0);
UPDATE bookings SET hourly_rate_snapshot=total_paise/(extract(epoch FROM ends_at-starts_at)/3600)::integer;
ALTER TABLE bookings ALTER COLUMN hourly_rate_snapshot SET NOT NULL;
CREATE FUNCTION capture_booking_rate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.hourly_rate_snapshot := NEW.total_paise/(extract(epoch FROM NEW.ends_at-NEW.starts_at)/3600)::integer;
 RETURN NEW;
END $$;
CREATE TRIGGER booking_rate_snapshot BEFORE INSERT ON bookings FOR EACH ROW EXECUTE FUNCTION capture_booking_rate();
CREATE FUNCTION extend_booking(p_booking uuid,p_driver uuid,p_hours integer)
RETURNS bookings LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE result bookings;
BEGIN
 IF p_hours IS NULL OR p_hours NOT BETWEEN 1 AND 3 THEN RAISE EXCEPTION 'Invalid extension' USING ERRCODE='22023'; END IF;
 UPDATE public.bookings SET ends_at=ends_at+make_interval(hours=>p_hours),total_paise=total_paise+hourly_rate_snapshot*p_hours
 WHERE id=p_booking AND driver_id=p_driver AND status='reserved' AND ends_at>now()
 AND ends_at-starts_at+make_interval(hours=>p_hours)<=interval '4 hours'
 RETURNING * INTO result;
 IF NOT FOUND THEN RAISE EXCEPTION 'Extension rejected' USING ERRCODE='22023'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION extend_booking(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION extend_booking(uuid,uuid,integer) TO parkin_api;
COMMIT;
