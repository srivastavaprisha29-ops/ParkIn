BEGIN;
CREATE OR REPLACE FUNCTION issue_pass(p_booking uuid,p_driver uuid,p_hash text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings; expiry timestamptz;
BEGIN
 SELECT * INTO b FROM public.bookings WHERE id=p_booking AND driver_id=p_driver FOR UPDATE;
 IF NOT FOUND OR b.status<>'reserved' OR b.hold_expires_at IS NOT NULL OR b.ends_at<=clock_timestamp()
 OR (b.duration_unit='hour' AND EXISTS(SELECT 1 FROM public.attendance_events WHERE booking_id=b.id)) OR (b.duration_unit IN ('day','month') AND EXISTS(SELECT 1 FROM public.extended_visits WHERE booking_id=b.id AND exited_at IS NULL)) THEN
 RAISE EXCEPTION 'Pass unavailable' USING ERRCODE='22023'; END IF;
 expiry:=least(b.ends_at,greatest(b.starts_at,clock_timestamp())+interval '15 minutes');
 INSERT INTO public.parking_passes(booking_id,token_hash,expires_at) VALUES(b.id,p_hash,expiry)
 ON CONFLICT(booking_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,redeemed_at=NULL;
 RETURN expiry;
END $$;
CREATE OR REPLACE FUNCTION redeem_pass(p_hash text,p_operator uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE bid uuid; p public.parking_passes; event jsonb;
BEGIN
 SELECT booking_id INTO bid FROM public.parking_passes WHERE token_hash=p_hash;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pass unavailable' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.bookings WHERE id=bid FOR UPDATE;
 SELECT * INTO p FROM public.parking_passes WHERE booking_id=bid FOR UPDATE;
 IF p.token_hash IS DISTINCT FROM p_hash OR p.redeemed_at IS NOT NULL OR p.expires_at<=clock_timestamp()
 THEN
 RAISE EXCEPTION 'Pass unavailable' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM public.bookings WHERE id=bid AND duration_unit IN ('day','month')) THEN
 event:=public.extended_visit_entry(bid,p_operator,gen_random_uuid());
 ELSE
 IF EXISTS(SELECT 1 FROM public.attendance_events WHERE booking_id=bid) THEN RAISE EXCEPTION 'Pass unavailable' USING ERRCODE='22023'; END IF;
 event:=public.record_attendance(bid,p_operator,'checked_in');
 END IF;
 UPDATE public.parking_passes SET redeemed_at=clock_timestamp() WHERE booking_id=bid;
 RETURN event;
END $$;
CREATE OR REPLACE FUNCTION record_attendance(p_booking uuid,p_operator uuid,p_decision text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings; e public.attendance_events; at_time timestamptz;
BEGIN
 SELECT b0.* INTO b FROM public.bookings b0 JOIN public.parking_spots s ON s.id=b0.spot_id
 WHERE b0.id=p_booking AND s.owner_id=p_operator FOR UPDATE OF b0 FOR SHARE OF s;
 IF NOT FOUND OR b.duration_unit IN ('day','month') THEN RAISE EXCEPTION 'Attendance unavailable' USING ERRCODE='22023'; END IF;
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
CREATE OR REPLACE FUNCTION checkout_booking(p_booking uuid,p_operator uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings; a public.attendance_events; e public.checkout_events; t timestamptz;
BEGIN
 SELECT b0.* INTO b FROM public.bookings b0 JOIN public.parking_spots s ON s.id=b0.spot_id
 WHERE b0.id=p_booking AND s.owner_id=p_operator FOR UPDATE OF b0 FOR SHARE OF s;
 IF NOT FOUND OR b.duration_unit IN ('day','month') THEN RAISE EXCEPTION 'Checkout unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM public.checkout_events WHERE booking_id=b.id;
 IF FOUND THEN RETURN to_jsonb(e); END IF;
 SELECT * INTO a FROM public.attendance_events WHERE booking_id=b.id AND decision='checked_in';
 IF NOT FOUND OR b.status<>'reserved' THEN RAISE EXCEPTION 'Checkout unavailable' USING ERRCODE='22023'; END IF;
 t:=clock_timestamp();
 INSERT INTO public.checkout_events VALUES(b.id,p_operator,t,greatest(0,floor(extract(epoch FROM t-a.recorded_at))::bigint)) RETURNING * INTO e;
 RETURN to_jsonb(e);
END $$;
GRANT EXECUTE ON FUNCTION public.extended_visit_exit(uuid,uuid,uuid) TO parkin_api;
COMMIT;
