BEGIN;
CREATE FUNCTION owner_occupancy(p_owner uuid,p_facility uuid,p_from timestamptz,p_to timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
WITH spots AS (
 SELECT id,facility_id,active FROM public.parking_spots WHERE owner_id=p_owner AND (p_facility IS NULL OR facility_id=p_facility)
), events AS (
 SELECT b.*,a.decision,a.recorded_at,c.checked_out_at FROM public.bookings b JOIN spots s ON s.id=b.spot_id
 LEFT JOIN public.attendance_events a ON a.booking_id=b.id LEFT JOIN public.checkout_events c ON c.booking_id=b.id
), current_counts AS (
 SELECT count(*) FILTER(WHERE s.active) AS active_capacity,
 count(*) FILTER(WHERE s.active AND EXISTS(SELECT 1 FROM events e WHERE e.spot_id=s.id AND e.status='reserved' AND (e.hold_expires_at IS NULL OR e.hold_expires_at>now()) AND e.starts_at<=now() AND e.ends_at>now())) AS reserved_now,
 count(*) FILTER(WHERE EXISTS(SELECT 1 FROM events e WHERE e.spot_id=s.id AND e.decision='checked_in' AND e.checked_out_at IS NULL)) AS recorded_occupied_now,
 count(*) FILTER(WHERE s.active AND public.facility_open(s.facility_id,now(),now()+interval '1 minute') AND NOT EXISTS(SELECT 1 FROM events e WHERE e.spot_id=s.id AND ((e.decision='checked_in' AND e.checked_out_at IS NULL) OR (e.status='reserved' AND (e.hold_expires_at IS NULL OR e.hold_expires_at>now()) AND e.starts_at<=now() AND e.ends_at>now())))) AS available_now
 FROM spots s
), cohort AS (
 SELECT * FROM events WHERE starts_at>=p_from AND starts_at<p_to
), buckets AS (
 SELECT t AS starts_at,least(t+interval '1 hour',p_to) AS ends_at FROM generate_series(p_from,p_to-interval '1 microsecond',interval '1 hour') t WHERE p_to>p_from AND p_to-p_from<=interval '31 days'
), hourly AS (
 SELECT h.starts_at,
 (SELECT count(DISTINCT e.spot_id) FROM events e WHERE e.status='reserved' AND e.hold_expires_at IS NULL AND e.starts_at<h.ends_at AND e.ends_at>h.starts_at) AS reserved_spots,
 (SELECT count(DISTINCT e.spot_id) FROM events e WHERE e.decision='checked_in' AND e.recorded_at<h.ends_at AND coalesce(e.checked_out_at,now())>h.starts_at AND h.starts_at<now()) AS recorded_occupied_spots
 FROM buckets h
)
SELECT jsonb_build_object('as_of',now(),'current',(SELECT to_jsonb(c) FROM current_counts c),
 'period',(SELECT jsonb_build_object('bookings',count(*),'cancelled',count(*) FILTER(WHERE status='cancelled' AND decision IS DISTINCT FROM 'no_show'),'no_show',count(*) FILTER(WHERE decision='no_show'),'completed_visits',count(*) FILTER(WHERE checked_out_at IS NOT NULL),'average_visit_seconds',avg(extract(epoch FROM checked_out_at-recorded_at)) FILTER(WHERE checked_out_at IS NOT NULL AND decision='checked_in')) FROM cohort),
 'hourly',(SELECT coalesce(jsonb_agg(to_jsonb(h) ORDER BY h.starts_at),'[]'::jsonb) FROM hourly h))
$$;
REVOKE ALL ON FUNCTION owner_occupancy(uuid,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION owner_occupancy(uuid,uuid,timestamptz,timestamptz) TO parkin_api;
COMMIT;
