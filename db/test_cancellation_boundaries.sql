BEGIN;
DO $$
DECLARE s uuid; d uuid:=gen_random_uuid(); b public.bookings; q jsonb; arrival timestamptz:=now()+interval '30 minutes';
BEGIN
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES(gen_random_uuid(),'Cancellation fixture','Test','Car',5000,'approved') RETURNING id INTO s;
 INSERT INTO public.bookings(spot_id,driver_id,starts_at,ends_at,total_paise,duration_unit,duration_count,extended_rate_snapshot) VALUES(s,d,arrival,arrival+interval '24 hours',100000000,'day',1,100000000) RETURNING * INTO b;
 q:=public.cancellation_quote(b.id,d);
 IF (q->>'feePaise')::integer<>25000000 OR (q->>'refundQuotePaise')::integer<>75000000 THEN RAISE EXCEPTION 'Incorrect late cancellation quote'; END IF;
 PERFORM public.cancel_booking(b.id,d);
 INSERT INTO public.bookings(spot_id,driver_id,starts_at,ends_at,total_paise,hold_expires_at) VALUES(s,d,arrival,arrival+interval '1 hour',5000,now()-interval '1 second') RETURNING * INTO b;
 BEGIN
  PERFORM public.cancellation_quote(b.id,d);
  RAISE EXCEPTION 'Expired hold quote unexpectedly accepted';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
 END;
END $$;
ROLLBACK;
