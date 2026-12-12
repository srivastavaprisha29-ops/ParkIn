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
COMMIT;
