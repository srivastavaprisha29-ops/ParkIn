BEGIN;
CREATE TABLE hold_requests (LIKE booking_requests INCLUDING ALL);
ALTER TABLE hold_requests ADD FOREIGN KEY(booking_id) REFERENCES bookings(id);
REVOKE ALL ON hold_requests FROM PUBLIC,parkin_api;
ALTER TABLE bookings ADD COLUMN hold_confirmed_at timestamptz;
-- Preserve known unconfirmed hold requests from earlier migration.
WITH moved AS (DELETE FROM booking_requests r USING bookings b WHERE r.booking_id=b.id AND b.hold_expires_at IS NOT NULL RETURNING r.*)
INSERT INTO hold_requests SELECT * FROM moved;
CREATE OR REPLACE FUNCTION create_hold(p_spot uuid,p_driver uuid,p_start timestamptz,p_hours integer,p_key uuid)
RETURNS bookings LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE req public.hold_requests; b public.bookings;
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

CREATE OR REPLACE FUNCTION confirm_hold(p_booking uuid,p_driver uuid) RETURNS bookings
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND driver_id=p_driver FOR UPDATE;
 IF NOT FOUND OR b.status<>'reserved' THEN RAISE EXCEPTION 'Hold unavailable' USING ERRCODE='22023'; END IF;
 IF b.hold_confirmed_at IS NOT NULL THEN RETURN b; END IF;
 IF b.hold_expires_at IS NULL OR b.hold_expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'Hold unavailable' USING ERRCODE='22023'; END IF;
 UPDATE public.bookings SET hold_expires_at=NULL,hold_confirmed_at=clock_timestamp() WHERE id=p_booking RETURNING * INTO b;
 RETURN b;
END $$;
COMMIT;
