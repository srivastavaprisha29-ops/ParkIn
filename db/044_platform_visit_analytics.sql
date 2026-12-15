BEGIN;
CREATE OR REPLACE FUNCTION admin_platform_analytics(p_actor uuid,p_from timestamptz,p_to timestamptz) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF public.account_access(p_actor) <> '{"role":"admin","suspended":false}'::jsonb THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<=p_from OR p_to-p_from>interval '93 days' THEN RAISE EXCEPTION 'invalid range' USING ERRCODE='22023'; END IF;
 WITH cohort AS (
 SELECT b.*,a.decision,c.checked_out_at FROM public.bookings b LEFT JOIN public.attendance_events a ON a.booking_id=b.id LEFT JOIN public.checkout_events c ON c.booking_id=b.id WHERE b.starts_at>=p_from AND b.starts_at<p_to
 ), daily AS (
 SELECT (starts_at AT TIME ZONE 'Asia/Kolkata')::date AS day,count(*) AS bookings,count(*) FILTER(WHERE status='cancelled') AS cancelled,count(*) FILTER(WHERE decision='no_show') AS no_show,coalesce(sum(total_paise) FILTER(WHERE status='reserved' AND hold_expires_at IS NULL),0) AS booking_value_paise FROM cohort GROUP BY 1
 )
 SELECT jsonb_build_object(
 'as_of',statement_timestamp(),'from',p_from,'to',p_to,'currency','INR','basis','scheduled_start_current_status_not_payments',
 'accounts',(SELECT jsonb_build_object('explicit_role_records',count(*),'owners',count(*) FILTER(WHERE role='owner' AND NOT suspended),'admins',count(*) FILTER(WHERE role='admin' AND NOT suspended),'suspended',count(*) FILTER(WHERE suspended)) FROM public.account_roles),
 'inventory',(SELECT jsonb_build_object('spots',count(*),'eligible_active_spots',count(*) FILTER(WHERE active AND public.listing_eligible(id)),'pending_spots',count(*) FILTER(WHERE moderation_status='pending')) FROM public.parking_spots),
 'facilities',(SELECT jsonb_build_object('total',count(*),'approved',count(*) FILTER(WHERE moderation_status='approved'),'pending',count(*) FILTER(WHERE moderation_status='pending')) FROM public.facilities),
 'bookings',(SELECT jsonb_build_object('total',count(*),'cancelled',count(*) FILTER(WHERE status='cancelled'),'no_show',count(*) FILTER(WHERE decision='no_show'),'checked_out',count(*) FILTER(WHERE (duration_unit='hour' AND checked_out_at IS NOT NULL) OR EXISTS(SELECT 1 FROM public.extended_visits v WHERE v.booking_id=cohort.id AND v.exited_at IS NOT NULL)),'completed_visits',(SELECT count(*) FROM cohort c WHERE c.duration_unit='hour' AND c.checked_out_at IS NOT NULL)+(SELECT count(*) FROM public.extended_visits v JOIN cohort c ON c.id=v.booking_id WHERE v.exited_at IS NOT NULL),'confirmed_booking_value_paise',coalesce(sum(total_paise) FILTER(WHERE status='reserved' AND hold_expires_at IS NULL),0),'settled_revenue_paise',NULL,'cancellation_rate',count(*) FILTER(WHERE status='cancelled')::numeric/nullif(count(*),0)) FROM cohort),
 'occupancy_now',(SELECT count(DISTINCT b.spot_id) FROM public.bookings b WHERE (b.duration_unit='hour' AND EXISTS(SELECT 1 FROM public.attendance_events a WHERE a.booking_id=b.id AND a.decision='checked_in') AND NOT EXISTS(SELECT 1 FROM public.checkout_events c WHERE c.booking_id=b.id)) OR EXISTS(SELECT 1 FROM public.extended_visits v WHERE v.booking_id=b.id AND v.exited_at IS NULL)),
 'support',(SELECT jsonb_build_object('created',count(*),'open',count(*) FILTER(WHERE status='open'),'in_review',count(*) FILTER(WHERE status='in_review'),'resolved',count(*) FILTER(WHERE status='resolved'),'average_resolution_seconds',avg(extract(epoch FROM updated_at-created_at)) FILTER(WHERE status='resolved')) FROM public.support_tickets WHERE created_at>=p_from AND created_at<p_to),
 'daily',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY day) FROM daily d),'[]'::jsonb)
 ) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION admin_platform_analytics(uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_platform_analytics(uuid,timestamptz,timestamptz) TO parkin_api;
COMMIT;
