BEGIN;
CREATE TABLE support_tickets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), driver_id uuid NOT NULL, booking_id uuid NOT NULL REFERENCES bookings(id), category text NOT NULL CHECK(category IN ('access','booking','payment','safety','other')), status text NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_review','resolved')), assigned_to uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE support_messages(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,ticket_id uuid NOT NULL REFERENCES support_tickets(id),actor_id uuid NOT NULL,body text NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 2000),created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE UNIQUE INDEX support_one_open ON support_tickets(booking_id,category) WHERE status<>'resolved';
REVOKE ALL ON support_tickets,support_messages FROM PUBLIC,parkin_api;
CREATE FUNCTION support_create(p_actor uuid,p_booking uuid,p_category text,p_body text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE t public.support_tickets;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.bookings WHERE id=p_booking AND driver_id=p_actor) THEN RAISE EXCEPTION 'booking unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO public.support_tickets(driver_id,booking_id,category) VALUES(p_actor,p_booking,p_category) RETURNING * INTO t;
 INSERT INTO public.support_messages(ticket_id,actor_id,body) VALUES(t.id,p_actor,p_body);
 RETURN to_jsonb(t);
EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'ticket already open' USING ERRCODE='22023';
END $$;
CREATE FUNCTION support_list(p_actor uuid,p_admin boolean) RETURNS SETOF support_tickets LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 IF p_admin AND public.account_access(p_actor) <> '{"role":"admin","suspended":false}'::jsonb THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT * FROM public.support_tickets WHERE (p_admin OR driver_id=p_actor) ORDER BY updated_at DESC,id LIMIT 100;
END $$;
CREATE FUNCTION support_thread(p_actor uuid,p_id uuid) RETURNS SETOF support_messages LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.support_tickets WHERE id=p_id AND (driver_id=p_actor OR public.account_access(p_actor)='{"role":"admin","suspended":false}'::jsonb)) THEN RAISE EXCEPTION 'ticket unavailable' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT * FROM public.support_messages WHERE ticket_id=p_id ORDER BY id LIMIT 200;
END $$;
CREATE FUNCTION support_reply(p_actor uuid,p_id uuid,p_body text,p_status text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE t public.support_tickets; is_admin boolean;
BEGIN
 is_admin:=public.account_access(p_actor)='{"role":"admin","suspended":false}'::jsonb;
 SELECT * INTO t FROM public.support_tickets WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR (t.driver_id<>p_actor AND NOT is_admin) OR t.status='resolved' OR (p_status IS NOT NULL AND (NOT is_admin OR p_status NOT IN ('in_review','resolved'))) THEN RAISE EXCEPTION 'ticket unavailable' USING ERRCODE='22023'; END IF;
 INSERT INTO public.support_messages(ticket_id,actor_id,body) VALUES(p_id,p_actor,p_body);
 UPDATE public.support_tickets SET updated_at=clock_timestamp(),status=coalesce(p_status,status),assigned_to=CASE WHEN is_admin THEN p_actor ELSE assigned_to END WHERE id=p_id RETURNING * INTO t;
 IF is_admin THEN INSERT INTO public.admin_audit(actor_id,target_id,action,details) VALUES(p_actor,p_id,'support_reply',jsonb_build_object('status',t.status)); END IF;
 RETURN to_jsonb(t);
END $$;
REVOKE ALL ON FUNCTION support_create(uuid,uuid,text,text),support_list(uuid,boolean),support_thread(uuid,uuid),support_reply(uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION support_create(uuid,uuid,text,text),support_list(uuid,boolean),support_thread(uuid,uuid),support_reply(uuid,uuid,text,text) TO parkin_api;
COMMIT;
