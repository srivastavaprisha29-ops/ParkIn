BEGIN;
DO $$
DECLARE s uuid; owner uuid:=gen_random_uuid(); arrival timestamptz:=now()+interval '2 days'; q jsonb;
BEGIN
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,daily_rate_paise,moderation_status) VALUES(owner,'Overflow fixture','Test','Car',5000,100000000,'approved') RETURNING id INTO s;
 BEGIN
  PERFORM public.extended_quote(s,arrival,'day',30);
  RAISE EXCEPTION 'Expected unsupported total rejection';
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public.search_extended(arrival,'day',30,'Overflow fixture',NULL,NULL) x WHERE x.id=s) THEN RAISE EXCEPTION 'Overflow listing returned'; END IF;
 q:=public.extended_quote(s,arrival,'day',21);
 IF (q->>'total_paise')::bigint<>2100000000 THEN RAISE EXCEPTION 'Safe total incorrect'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.search_extended(arrival,'day',21,'Overflow fixture',NULL,2100000000) x WHERE x.id=s AND x.total_paise=2100000000) THEN RAISE EXCEPTION 'Safe listing missing'; END IF;
END $$;
ROLLBACK;
