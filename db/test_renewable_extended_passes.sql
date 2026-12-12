BEGIN;
DO $$
DECLARE o uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); s uuid; b uuid; v uuid; t timestamptz:=now()-interval '1 hour'; q jsonb; h text:=repeat('a',64); j text:=repeat('b',64);
BEGIN
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES(o,'Pass fixture','Test','Car',5000,'approved') RETURNING id INTO s;
 INSERT INTO public.bookings(spot_id,driver_id,starts_at,ends_at,total_paise,duration_unit,duration_count,extended_rate_snapshot) VALUES(s,d,t,t+interval '24 hours',10000,'day',1,10000) RETURNING id INTO b;
 PERFORM public.issue_pass(b,d,h);
 q:=public.redeem_pass(h,o); v:=(q->>'id')::uuid;
 BEGIN
 PERFORM public.redeem_pass(h,o); RAISE EXCEPTION 'Replay accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 BEGIN
 PERFORM public.issue_pass(b,d,j); RAISE EXCEPTION 'Pass issued during open visit';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END;
 PERFORM public.extended_visit_exit(b,o,v);
 PERFORM public.issue_pass(b,d,j);
 q:=public.redeem_pass(j,o);
 IF (q->>'id')::uuid=v OR (SELECT count(*) FROM public.extended_visits WHERE booking_id=b)<>2 THEN RAISE EXCEPTION 'Second visit missing'; END IF;
END $$;
ROLLBACK;
