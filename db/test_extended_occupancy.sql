BEGIN;
DO $$
DECLARE o uuid:=gen_random_uuid(); s uuid; b uuid; t timestamptz:=now()-interval '3 hours'; q jsonb;
BEGIN
 INSERT INTO public.parking_spots(owner_id,name,area,vehicle,hourly_rate_paise,moderation_status) VALUES(o,'Occupancy fixture','Test','Car',5000,'approved') RETURNING id INTO s;
 INSERT INTO public.bookings(spot_id,driver_id,starts_at,ends_at,total_paise,duration_unit,duration_count,extended_rate_snapshot) VALUES(s,gen_random_uuid(),t,t+interval '24 hours',10000,'day',1,10000) RETURNING id INTO b;
 INSERT INTO public.extended_visits(booking_id,entered_at,exited_at,entry_operator,exit_operator) VALUES(b,t,t+interval '1 hour',o,o),(b,t+interval '1 hour',t+interval '2 hours',o,o);
 INSERT INTO public.extended_visits(booking_id,entered_at,entry_operator) VALUES(b,t+interval '2 hours',o);
 q:=public.owner_occupancy(o,NULL,t,now());
 IF (q#>>'{period,bookings}')::int IS DISTINCT FROM 1 OR (q#>>'{period,completed_visits}')::int IS DISTINCT FROM 2 OR (q#>>'{period,average_visit_seconds}')::numeric IS DISTINCT FROM 3600 OR (q#>>'{current,recorded_occupied_now}')::int IS DISTINCT FROM 1 OR (q#>>'{current,available_now}')::int IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'Incorrect occupancy: %',q; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(q->'hourly') h WHERE (h->>'recorded_occupied_spots')::int IS DISTINCT FROM 1) THEN RAISE EXCEPTION 'Incorrect hourly occupancy'; END IF;
END $$;
ROLLBACK;
