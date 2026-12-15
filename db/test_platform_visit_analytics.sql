BEGIN;
DO $$
DECLARE a uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); s uuid; b uuid; t timestamptz:=now()-interval '3 hours'; q jsonb; before_q jsonb;
BEGIN
 INSERT INTO public.account_roles(actor_id,role) VALUES(a,'admin');
 before_q:=public.admin_platform_analytics(a,t,now());
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES(o,'Platform visit fixture','Test','Car',5000,'approved') RETURNING id INTO s;
 INSERT INTO public.bookings(spot_id,driver_id,starts_at,ends_at,total_paise,duration_unit,duration_count,extended_rate_snapshot) VALUES(s,gen_random_uuid(),t,t+interval '24 hours',10000,'day',1,10000) RETURNING id INTO b;
 INSERT INTO public.extended_visits(booking_id,entered_at,exited_at,entry_operator,exit_operator) VALUES(b,t,t+interval '1 hour',o,o),(b,t+interval '1 hour',t+interval '2 hours',o,o);
 INSERT INTO public.extended_visits(booking_id,entered_at,entry_operator) VALUES(b,t+interval '2 hours',o);
 q:=public.admin_platform_analytics(a,t,now());
 IF (q#>>'{bookings,total}')::int-(before_q#>>'{bookings,total}')::int IS DISTINCT FROM 1 OR (q#>>'{bookings,completed_visits}')::int-(before_q#>>'{bookings,completed_visits}')::int IS DISTINCT FROM 2 OR (q->>'occupancy_now')::int-(before_q->>'occupancy_now')::int IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Incorrect platform visit metrics'; END IF;
 BEGIN
 PERFORM public.admin_platform_analytics(o,t,now()); RAISE EXCEPTION 'Unauthorized analytics';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
