BEGIN;
CREATE TABLE checkout_events (
 booking_id uuid PRIMARY KEY REFERENCES bookings(id),
 operator_id uuid NOT NULL,
 checked_out_at timestamptz NOT NULL,
 duration_seconds bigint NOT NULL CHECK(duration_seconds>=0)
);
REVOKE ALL ON checkout_events FROM PUBLIC,parkin_api;
CREATE FUNCTION checkout_booking(p_booking uuid,p_operator uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings; a public.attendance_events; e public.checkout_events; t timestamptz;
BEGIN
 SELECT b0.* INTO b FROM public.bookings b0 JOIN public.parking_spots s ON s.id=b0.spot_id
 WHERE b0.id=p_booking AND s.owner_id=p_operator FOR UPDATE OF b0 FOR SHARE OF s;
 IF NOT FOUND THEN RAISE EXCEPTION 'Checkout unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM public.checkout_events WHERE booking_id=b.id;
 IF FOUND THEN RETURN to_jsonb(e); END IF;
 SELECT * INTO a FROM public.attendance_events WHERE booking_id=b.id AND decision='checked_in';
 IF NOT FOUND OR b.status<>'reserved' THEN RAISE EXCEPTION 'Checkout unavailable' USING ERRCODE='22023'; END IF;
 t:=clock_timestamp();
 INSERT INTO public.checkout_events VALUES(b.id,p_operator,t,greatest(0,floor(extract(epoch FROM t-a.recorded_at))::bigint)) RETURNING * INTO e;
 RETURN to_jsonb(e);
END $$;
CREATE FUNCTION api_visit_history(p_driver uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.checked_in_at DESC),'[]'::jsonb)
 FROM (SELECT b.id AS booking_id,a.recorded_at AS checked_in_at,c.checked_out_at,c.duration_seconds
 FROM public.bookings b JOIN public.attendance_events a ON a.booking_id=b.id AND a.decision='checked_in'
 LEFT JOIN public.checkout_events c ON c.booking_id=b.id WHERE b.driver_id=p_driver ORDER BY a.recorded_at DESC LIMIT 100) v
$$;
REVOKE ALL ON FUNCTION checkout_booking(uuid,uuid),api_visit_history(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION checkout_booking(uuid,uuid),api_visit_history(uuid) TO parkin_api;
COMMIT;
