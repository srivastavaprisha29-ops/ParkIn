BEGIN;
CREATE TABLE owner_applications(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), applicant_id uuid NOT NULL, business_name text NOT NULL CHECK(length(trim(business_name)) BETWEEN 1 AND 120), description text NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 1000), status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')), submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(), reviewed_at timestamptz, reviewer_id uuid, reason text);
CREATE UNIQUE INDEX owner_one_pending ON owner_applications(applicant_id) WHERE status='pending';
REVOKE ALL ON owner_applications FROM PUBLIC,parkin_api;
CREATE FUNCTION submit_owner_application(p_actor uuid,p_name text,p_description text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE a public.owner_applications;
BEGIN
 IF public.account_access(p_actor) <> '{"role":"driver","suspended":false}'::jsonb THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 INSERT INTO public.owner_applications(applicant_id,business_name,description) VALUES(p_actor,p_name,p_description) RETURNING * INTO a;
 RETURN to_jsonb(a);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'pending application exists' USING ERRCODE='22023';
END $$;
CREATE FUNCTION my_owner_applications(p_actor uuid) RETURNS SETOF owner_applications LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT * FROM public.owner_applications WHERE applicant_id=p_actor ORDER BY submitted_at DESC,id LIMIT 100
$$;
CREATE FUNCTION admin_owner_queue(p_actor uuid) RETURNS SETOF owner_applications LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 IF public.account_access(p_actor) <> '{"role":"admin","suspended":false}'::jsonb THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT * FROM public.owner_applications WHERE status='pending' ORDER BY submitted_at,id LIMIT 100;
END $$;
CREATE FUNCTION review_owner_application(p_actor uuid,p_id uuid,p_approve boolean,p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE a public.owner_applications;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.account_roles WHERE actor_id=p_actor AND role='admin' AND NOT suspended FOR SHARE) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO a FROM public.owner_applications WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR a.status<>'pending' OR a.applicant_id=p_actor OR length(trim(coalesce(p_reason,''))) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'review unavailable' USING ERRCODE='22023'; END IF;
 IF p_approve THEN
 INSERT INTO public.account_roles(actor_id,role) VALUES(a.applicant_id,'owner') ON CONFLICT(actor_id) DO UPDATE SET role='owner' WHERE account_roles.role='driver' AND NOT account_roles.suspended;
 IF NOT FOUND THEN RAISE EXCEPTION 'account unavailable' USING ERRCODE='22023'; END IF;
 END IF;
 UPDATE public.owner_applications SET status=CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,reviewed_at=clock_timestamp(),reviewer_id=p_actor,reason=p_reason WHERE id=p_id RETURNING * INTO a;
 INSERT INTO public.admin_audit(actor_id,target_id,action,details) VALUES(p_actor,a.applicant_id,'owner_application_review',jsonb_build_object('application_id',a.id,'status',a.status,'reason',p_reason));
 RETURN to_jsonb(a);
END $$;
REVOKE ALL ON FUNCTION submit_owner_application(uuid,text,text),my_owner_applications(uuid),admin_owner_queue(uuid),review_owner_application(uuid,uuid,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION submit_owner_application(uuid,text,text),my_owner_applications(uuid),admin_owner_queue(uuid),review_owner_application(uuid,uuid,boolean,text) TO parkin_api;
COMMIT;
