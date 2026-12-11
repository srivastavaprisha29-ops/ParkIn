BEGIN;
DO $$
DECLARE o uuid:=gen_random_uuid(); f uuid; s uuid; b public.bookings; arrival timestamptz:=((date_trunc('day',now() AT TIME ZONE 'Asia/Kolkata')+interval '2 days') AT TIME ZONE 'Asia/Kolkata'); d integer;
BEGIN
 INSERT INTO public.facilities(owner_id,name,address,moderation_status) VALUES(o,'Schedule fixture','Test address','approved') RETURNING id INTO f;
 INSERT INTO public.facility_hours SELECT f,i,0,1440 FROM generate_series(1,7) i;
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,daily_rate_paise,facility_id,moderation_status) VALUES(o,'Schedule bay','Test','Car',5000,10000,f,'approved') RETURNING id INTO s;
 b:=public.create_extended_hold(s,gen_random_uuid(),arrival,'day',2,gen_random_uuid());
 d:=extract(isodow FROM (arrival AT TIME ZONE 'Asia/Kolkata')+interval '1 day');
 BEGIN
  PERFORM public.owner_close_day(o,f,d);
  RAISE EXCEPTION 'Expected second-day closure rejection';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
 END;
 IF NOT EXISTS(SELECT 1 FROM public.facility_hours WHERE facility_id=f AND weekday=d) THEN RAISE EXCEPTION 'Schedule changed despite rejection'; END IF;
 d:=extract(isodow FROM (arrival AT TIME ZONE 'Asia/Kolkata')+interval '2 days');
 PERFORM public.owner_close_day(o,f,d);
 IF EXISTS(SELECT 1 FROM public.facility_hours WHERE facility_id=f AND weekday=d) THEN RAISE EXCEPTION 'Non-overlapping closure not applied'; END IF;
END $$;
ROLLBACK;
