BEGIN;
CREATE TABLE extension_requests (
 driver_id uuid NOT NULL, request_key uuid NOT NULL, booking_id uuid NOT NULL,
 hours integer NOT NULL CHECK(hours BETWEEN 1 AND 3), response jsonb,
 PRIMARY KEY(driver_id,request_key)
);
REVOKE ALL ON extension_requests FROM PUBLIC,parkin_api;
CREATE FUNCTION extend_once(p_booking uuid,p_driver uuid,p_hours integer,p_key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE req public.extension_requests; result jsonb;
BEGIN
 INSERT INTO public.extension_requests(driver_id,request_key,booking_id,hours)
 VALUES(p_driver,p_key,p_booking,p_hours) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT req FROM public.extension_requests WHERE driver_id=p_driver AND request_key=p_key FOR UPDATE;
 IF req.booking_id IS DISTINCT FROM p_booking OR req.hours IS DISTINCT FROM p_hours THEN
 RAISE EXCEPTION 'Key reused with different extension' USING ERRCODE='22023'; END IF;
 IF req.response IS NOT NULL THEN RETURN req.response; END IF;
 SELECT to_jsonb(b) INTO result FROM public.extend_booking(p_booking,p_driver,p_hours) b;
 UPDATE public.extension_requests SET response=result WHERE driver_id=p_driver AND request_key=p_key;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION extend_once(uuid,uuid,integer,uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION extend_booking(uuid,uuid,integer) FROM parkin_api;
GRANT EXECUTE ON FUNCTION extend_once(uuid,uuid,integer,uuid) TO parkin_api;
COMMIT;
