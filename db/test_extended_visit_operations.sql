BEGIN;
DO $$
DECLARE o uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); s uuid; b uuid; v uuid:=gen_random_uuid(); w uuid:=gen_random_uuid(); t timestamptz:=now()-interval '1 hour'; q jsonb;
BEGIN
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES(o,'Visit operations','Test','Car',5000,'approved') RETURNING id INTO s;
 INSERT INTO public.bookings(spot_id,driver_id,starts_at,ends_at,total_paise,duration_unit,duration_count,extended_rate_snapshot) VALUES(s,d,t,t+interval '24 hours',10000,'day',1,10000) RETURNING id INTO b;
 BEGIN
 PERFORM public.extended_visit_entry(b,d,v);
 RAISE EXCEPTION 'Unauthorized entry accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
 END;
 q:=public.extended_visit_entry(b,o,v);
 IF q IS DISTINCT FROM public.extended_visit_entry(b,o,v) THEN RAISE EXCEPTION 'Entry retry changed'; END IF;
 BEGIN
 PERFORM public.extended_visit_entry(b,o,w);
 RAISE EXCEPTION 'Second open visit accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
 END;
 q:=public.extended_visit_exit(b,o,v);
 IF q IS DISTINCT FROM public.extended_visit_exit(b,o,v) THEN RAISE EXCEPTION 'Exit retry changed'; END IF;
 PERFORM public.extended_visit_entry(b,o,w);
 IF (SELECT count(*) FROM public.extended_visits WHERE booking_id=b)<>2 THEN RAISE EXCEPTION 'Repeat visit missing'; END IF;
END $$;
ROLLBACK;
