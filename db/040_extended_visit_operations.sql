BEGIN;
CREATE FUNCTION public.extended_visit_entry(p_booking uuid,p_operator uuid,p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE b public.bookings; v public.extended_visits; t timestamptz;
BEGIN
 SELECT b0.* INTO b FROM public.bookings b0 JOIN public.parking_spots s ON s.id=b0.spot_id WHERE b0.id=p_booking AND s.owner_id=p_operator FOR UPDATE OF b0 FOR SHARE OF s;
 IF NOT FOUND OR b.duration_unit NOT IN ('day','month') OR p_visit IS NULL THEN RAISE EXCEPTION 'Visit unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO v FROM public.extended_visits WHERE id=p_visit;
 IF FOUND THEN
 IF v.booking_id=p_booking AND v.entry_operator=p_operator THEN RETURN to_jsonb(v); END IF;
 RAISE EXCEPTION 'Visit unavailable' USING ERRCODE='22023'; END IF;
 t:=clock_timestamp();
 IF b.status<>'reserved' OR b.hold_expires_at IS NOT NULL OR t<b.starts_at OR t>=b.ends_at OR EXISTS(SELECT 1 FROM public.extended_visits WHERE booking_id=b.id AND exited_at IS NULL) THEN RAISE EXCEPTION 'Visit unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO public.extended_visits(id,booking_id,entered_at,entry_operator) VALUES(p_visit,b.id,t,p_operator) RETURNING * INTO v;
 RETURN to_jsonb(v);
END $$;
CREATE FUNCTION public.extended_visit_exit(p_booking uuid,p_operator uuid,p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE v public.extended_visits;
BEGIN
 PERFORM 1 FROM public.bookings b JOIN public.parking_spots s ON s.id=b.spot_id WHERE b.id=p_booking AND s.owner_id=p_operator AND b.duration_unit IN ('day','month') FOR UPDATE OF b FOR SHARE OF s;
 IF NOT FOUND THEN RAISE EXCEPTION 'Visit unavailable' USING ERRCODE='22023'; END IF;
 SELECT * INTO v FROM public.extended_visits WHERE id=p_visit AND booking_id=p_booking FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Visit unavailable' USING ERRCODE='22023'; END IF;
 IF v.exited_at IS NULL THEN UPDATE public.extended_visits SET exited_at=greatest(clock_timestamp(),entered_at),exit_operator=p_operator WHERE id=v.id RETURNING * INTO v; END IF;
 RETURN to_jsonb(v);
END $$;
REVOKE ALL ON FUNCTION public.extended_visit_entry(uuid,uuid,uuid),public.extended_visit_exit(uuid,uuid,uuid) FROM PUBLIC,parkin_api;
COMMIT;
