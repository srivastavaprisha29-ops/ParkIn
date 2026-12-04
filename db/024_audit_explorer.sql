BEGIN;
CREATE INDEX admin_audit_target_id_idx ON admin_audit(target_id,id DESC);
CREATE INDEX admin_audit_actor_id_idx ON admin_audit(actor_id,id DESC);
CREATE INDEX admin_audit_action_id_idx ON admin_audit(action,id DESC);
CREATE FUNCTION admin_audit_page(p_actor uuid,p_from timestamptz,p_to timestamptz,p_action text,p_target uuid,p_reviewer uuid,p_before bigint,p_limit integer) RETURNS SETOF admin_audit LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 IF public.account_access(p_actor) <> '{"role":"admin","suspended":false}'::jsonb THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<=p_from OR p_to-p_from>interval '93 days' OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'invalid audit range' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT * FROM public.admin_audit a WHERE a.recorded_at>=p_from AND a.recorded_at<p_to AND (p_action IS NULL OR a.action=p_action) AND (p_target IS NULL OR a.target_id=p_target) AND (p_reviewer IS NULL OR a.actor_id=p_reviewer) AND (p_before IS NULL OR a.id<p_before) ORDER BY a.id DESC LIMIT p_limit;
END $$;
REVOKE ALL ON FUNCTION admin_audit_page(uuid,timestamptz,timestamptz,text,uuid,uuid,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_audit_page(uuid,timestamptz,timestamptz,text,uuid,uuid,bigint,integer) TO parkin_api;
COMMIT;
