-- Grants for the restricted application role (created by the migration runner).
GRANT USAGE ON SCHEMA public TO agentbase_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, sessions, auth_tokens TO agentbase_app;
GRANT SELECT, UPDATE ON workspaces TO agentbase_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON members, invitations, api_keys, agents TO agentbase_app;
GRANT SELECT, INSERT ON audit_logs TO agentbase_app;
GRANT EXECUTE ON FUNCTION create_workspace(uuid,text,text), accept_invitation(text,uuid,text),
  auth_api_key(text), app_ws(), app_user() TO agentbase_app;
