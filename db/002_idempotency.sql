BEGIN;
CREATE TABLE booking_requests (
 driver_id uuid NOT NULL,
 request_key uuid NOT NULL,
 spot_id uuid NOT NULL,
 starts_at timestamptz NOT NULL,
 hours integer NOT NULL CHECK (hours BETWEEN 1 AND 4),
 booking_id uuid REFERENCES bookings(id),
 PRIMARY KEY(driver_id,request_key)
);
CREATE FUNCTION reserve_once(p_spot uuid,p_driver uuid,p_start timestamptz,p_hours integer,p_key uuid)
RETURNS bookings LANGUAGE plpgsql AS $$
DECLARE request booking_requests; result bookings;
BEGIN
 INSERT INTO booking_requests(driver_id,request_key,spot_id,starts_at,hours)
 VALUES(p_driver,p_key,p_spot,p_start,p_hours)
 ON CONFLICT(driver_id,request_key) DO NOTHING;
 SELECT * INTO STRICT request FROM booking_requests WHERE driver_id=p_driver AND request_key=p_key FOR UPDATE;
 IF request.spot_id IS DISTINCT FROM p_spot OR request.starts_at IS DISTINCT FROM p_start OR request.hours IS DISTINCT FROM p_hours THEN
   RAISE EXCEPTION 'Idempotency key reused with different request' USING ERRCODE='22023';
 END IF;
 IF request.booking_id IS NOT NULL THEN
   SELECT * INTO STRICT result FROM bookings WHERE id=request.booking_id;
   RETURN result;
 END IF;
 result := reserve_spot(p_spot,p_driver,p_start,p_hours);
 UPDATE booking_requests SET booking_id=result.id WHERE driver_id=p_driver AND request_key=p_key;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION reserve_once(uuid,uuid,timestamptz,integer,uuid) FROM PUBLIC;
COMMIT;
