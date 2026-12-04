BEGIN;
CREATE TABLE account_roles(actor_id uuid PRIMARY KEY, role text NOT NULL CHECK(role IN ('driver','owner','admin')), suspended boolean NOT NULL DEFAULT false);
CREATE TABLE admin_audit(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id uuid NOT NULL, target_id uuid NOT NULL, action text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(), details jsonb NOT NULL);
REVOKE ALL ON account_roles,admin_audit FROM PUBLIC,parkin_api;
CREATE FUNCTION account_access(p_actor uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
 SELECT coalesce((SELECT jsonb_build_object('role',role,'suspended',suspended) FROM public.account_roles WHERE actor_id=p_actor),jsonb_build_object('role','driver','suspended',false))
$$;
CREATE FUNCTION admin_set_account(p_actor uuid,p_target uuid,p_role text,p_suspended boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.account_roles WHERE actor_id=p_actor AND role='admin' AND NOT suspended FOR SHARE) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 IF p_actor=p_target OR p_role NOT IN ('driver','owner') THEN RAISE EXCEPTION 'invalid target or role' USING ERRCODE='22023'; END IF;
 INSERT INTO public.account_roles(actor_id,role,suspended) VALUES(p_target,p_role,p_suspended)
 ON CONFLICT(actor_id) DO UPDATE SET role=excluded.role,suspended=excluded.suspended WHERE account_roles.role<>'admin'
 RETURNING jsonb_build_object('role',role,'suspended',suspended) INTO result;
 IF result IS NULL THEN RAISE EXCEPTION 'protected administrator' USING ERRCODE='22023'; END IF;
 INSERT INTO public.admin_audit(actor_id,target_id,action,details) VALUES(p_actor,p_target,'account_update',result);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION account_access(uuid),admin_set_account(uuid,uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION account_access(uuid),admin_set_account(uuid,uuid,text,boolean) TO parkin_api;
COMMIT;
