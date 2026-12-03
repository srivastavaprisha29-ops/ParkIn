BEGIN;
CREATE TABLE attendance_events (
 booking_id uuid PRIMARY KEY REFERENCES bookings(id),
 operator_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('checked_in','no_show')),
 recorded_at timestamptz NOT NULL,
 policy_version text NOT NULL
);
REVOKE ALL ON attendance_events FROM PUBLIC,parkin_api;
CREATE FUNCTION record_attendance(p_booking uuid,p_operator uuid,p_decision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings; e public.attendance_events; at_time timestamptz;
BEGIN
 SELECT b0.* INTO b FROM public.bookings b0 JOIN public.parking_spots s ON s.id=b0.spot_id
 WHERE b0.id=p_booking AND s.owner_id=p_operator FOR UPDATE OF b0 FOR SHARE OF s;
 IF NOT FOUND THEN RAISE EXCEPTION 'Attendance unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM public.attendance_events WHERE booking_id=b.id;
 IF FOUND THEN
 IF e.decision=p_decision AND e.operator_id=p_operator THEN RETURN to_jsonb(e); END IF;
 RAISE EXCEPTION 'Attendance already recorded' USING ERRCODE='22023'; END IF;
 at_time:=clock_timestamp();
 IF b.status<>'reserved' OR b.hold_expires_at IS NOT NULL OR at_time<b.starts_at OR at_time>=b.ends_at
 OR p_decision IS NULL OR p_decision NOT IN ('checked_in','no_show')
 OR (p_decision='no_show' AND at_time<b.starts_at+interval '15 minutes') THEN
 RAISE EXCEPTION 'Attendance unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO public.attendance_events VALUES(b.id,p_operator,p_decision,at_time,'demo-v1') RETURNING * INTO e;
 IF p_decision='no_show' THEN UPDATE public.bookings SET status='cancelled',cancelled_at=at_time WHERE id=b.id; END IF;
 RETURN to_jsonb(e);
END $$;
REVOKE ALL ON FUNCTION record_attendance(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_attendance(uuid,uuid,text) TO parkin_api;
COMMIT;
