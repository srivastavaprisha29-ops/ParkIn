BEGIN;
CREATE OR REPLACE FUNCTION owner_occupancy(p_owner uuid,p_facility uuid,p_from timestamptz,p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
WITH spots AS (
 SELECT id,facility_id,active FROM public.parking_spots WHERE owner_id=p_owner AND (p_facility IS NULL OR facility_id=p_facility)
), events AS (
 SELECT b.*,a.decision,a.recorded_at,c.checked_out_at FROM public.bookings b JOIN spots s ON s.id=b.spot_id
 LEFT JOIN public.attendance_events a ON a.booking_id=b.id LEFT JOIN public.checkout_events c ON c.booking_id=b.id
), visits AS (
 SELECT e.id AS booking_id,e.spot_id,e.recorded_at AS entered_at,e.checked_out_at AS exited_at FROM events e WHERE e.duration_unit='hour' AND e.decision='checked_in'
 UNION ALL
 SELECT e.id,e.spot_id,v.entered_at,v.exited_at FROM events e JOIN public.extended_visits v ON v.booking_id=e.id
), current_counts AS (
 SELECT count(*) FILTER(WHERE s.active) AS active_capacity,
 count(*) FILTER(WHERE s.active AND EXISTS(SELECT 1 FROM events e WHERE e.spot_id=s.id AND e.status='reserved' AND (e.hold_expires_at IS NULL OR e.hold_expires_at>now()) AND e.starts_at<=now() AND e.ends_at>now())) AS reserved_now,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM visits e WHERE e.spot_id=s.id AND e.exited_at IS NULL)) AS recorded_occupied_now,
 count(*) FILTER(WHERE s.active AND public.facility_open(s.facility_id,now(),now()+interval '1 minute') AND NOT EXISTS(SELECT 1 FROM visits v WHERE v.spot_id=s.id AND v.exited_at IS NULL) AND NOT EXISTS(SELECT 1 FROM events e WHERE e.spot_id=s.id AND e.status='reserved' AND (e.hold_expires_at IS NULL OR e.hold_expires_at>now()) AND e.starts_at<=now() AND e.ends_at>now())) AS available_now
 FROM spots s
), cohort AS (
 SELECT * FROM events WHERE starts_at>=p_from AND starts_at<p_to
), buckets AS (
 SELECT t AS starts_at,least(t+interval '1 hour',p_to) AS ends_at FROM generate_series(p_from,p_to-interval '1 microsecond',interval '1 hour') t WHERE p_to>p_from AND p_to-p_from<=interval '31 days'
), hourly AS (
 SELECT h.starts_at,
 (SELECT count(DISTINCT e.spot_id) FROM events e WHERE e.status='reserved' AND e.hold_expires_at IS NULL AND e.starts_at<h.ends_at AND e.ends_at>h.starts_at) AS reserved_spots,
 (SELECT count(DISTINCT e.spot_id) FROM visits e WHERE e.entered_at<h.ends_at AND coalesce(e.exited_at,now())>h.starts_at AND h.starts_at<now()) AS recorded_occupied_spots
 FROM buckets h
)
SELECT jsonb_build_object('as_of',now(),'current',(SELECT to_jsonb(c) FROM current_counts c),
 'period',(SELECT jsonb_build_object('bookings',count(*),'cancelled',count(*) FILTER(WHERE status='cancelled' AND decision IS DISTINCT FROM 'no_show'),'no_show',count(*) FILTER(WHERE decision='no_show'),'completed_visits',(SELECT count(*) FROM visits v JOIN cohort b ON b.id=v.booking_id WHERE v.exited_at IS NOT NULL),'average_visit_seconds',(SELECT avg(extract(epoch FROM v.exited_at-v.entered_at)) FROM visits v JOIN cohort b ON b.id=v.booking_id WHERE v.exited_at IS NOT NULL)) FROM cohort),
 'hourly',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.starts_at),'[]'::jsonb) FROM hourly h))
$$;
REVOKE ALL ON FUNCTION owner_occupancy(uuid,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_occupancy(uuid,uuid,timestamptz,timestamptz) TO parkin_api;
COMMIT;
