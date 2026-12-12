BEGIN;
DO $$
DECLARE s uuid; b uuid; o uuid:=gen_random_uuid(); v uuid; t timestamptz:=now()+interval '1 day';
BEGIN
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES(o,'Visit fixture','Test','Car',5000,'approved') RETURNING id INTO s;
 INSERT INTO public.bookings(spot_id,driver_id,starts_at,ends_at,total_paise,duration_unit,duration_count,extended_rate_snapshot) VALUES(s,gen_random_uuid(),t,t+interval '24 hours',10000,'day',1,10000) RETURNING id INTO b;
 INSERT INTO public.extended_visits(booking_id,entered_at,entry_operator) VALUES(b,t,o) RETURNING id INTO v;
 BEGIN
 INSERT INTO public.extended_visits(booking_id,entered_at,entry_operator) VALUES(b,t,o);
 RAISE EXCEPTION 'Duplicate open visit accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 UPDATE public.extended_visits SET exited_at=t+interval '1 hour',exit_operator=o WHERE id=v;
 INSERT INTO public.extended_visits(booking_id,entered_at,entry_operator) VALUES(b,t+interval '2 hours',o);
 IF (SELECT count(*) FROM public.extended_visits WHERE booking_id=b)<>2 THEN RAISE EXCEPTION 'Visit history missing'; END IF;
END $$;
ROLLBACK;
