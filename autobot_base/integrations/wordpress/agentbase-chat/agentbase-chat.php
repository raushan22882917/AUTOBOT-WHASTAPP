<?php
/**
 * Plugin Name: Agentbase Chat
 * Description: Adds your Agentbase chat agent to every page. Optionally signs logged-in users so conversations link to their account.
 * Version: 0.1.0
 * Requires at least: 6.0
 * Requires PHP: 7.4
 * License: MIT
 */
if (!defined('ABSPATH')) { exit; }

add_action('admin_menu', function () {
    add_options_page('Agentbase Chat', 'Agentbase Chat', 'manage_options', 'agentbase-chat', 'agentbase_chat_settings_page');
});
add_action('admin_init', function () {
    register_setting('agentbase_chat', 'agentbase_agent_key', ['sanitize_callback' => function ($v) { return preg_match('/^[a-f0-9]{32}$/', $v) ? $v : ''; }]);
    register_setting('agentbase_chat', 'agentbase_host', ['sanitize_callback' => function ($v) { $v = esc_url_raw(trim($v)); return preg_match('#^https://#', $v) ? untrailingslashit($v) : ''; }]);
    register_setting('agentbase_chat', 'agentbase_identity_secret', ['sanitize_callback' => 'sanitize_text_field']);
});

function agentbase_chat_settings_page() {
    if (!current_user_can('manage_options')) { return; }
    ?>
    <div class="wrap"><h1>Agentbase Chat</h1>
    <form method="post" action="options.php"><?php settings_fields('agentbase_chat'); ?>
      <table class="form-table">
        <tr><th>Agentbase URL</th><td><input type="url" name="agentbase_host" value="<?php echo esc_attr(get_option('agentbase_host')); ?>" class="regular-text" placeholder="https://api.example.com"></td></tr>
        <tr><th>Agent public key</th><td><input type="text" name="agentbase_agent_key" value="<?php echo esc_attr(get_option('agentbase_agent_key')); ?>" class="regular-text" pattern="[a-f0-9]{32}"></td></tr>
        <tr><th>Identity secret (optional)</th><td><input type="password" name="agentbase_identity_secret" value="<?php echo esc_attr(get_option('agentbase_identity_secret')); ?>" class="regular-text" autocomplete="off">
          <p class="description">Server-side only. When set, logged-in users are signed with HS256 so chats link to their account.</p></td></tr>
      </table><?php submit_button(); ?></form></div>
    <?php
}

function agentbase_b64url($s) { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }

function agentbase_identity_token() {
    $secret = get_option('agentbase_identity_secret');
    if (!$secret || !is_user_logged_in()) { return null; }
    $u = wp_get_current_user();
    $h = agentbase_b64url(wp_json_encode(['alg' => 'HS256', 'typ' => 'JWT']));
    $p = agentbase_b64url(wp_json_encode(['sub' => 'wp:' . $u->ID, 'email' => $u->user_email, 'name' => $u->display_name, 'exp' => time() + 3600]));
    return "$h.$p." . agentbase_b64url(hash_hmac('sha256', "$h.$p", $secret, true));
}

add_action('wp_footer', function () {
    $host = get_option('agentbase_host'); $key = get_option('agentbase_agent_key');
    if (!$host || !$key) { return; }
    printf('<script src="%s/widget.js" data-agent="%s" async></script>', esc_url($host), esc_attr($key));
    $token = agentbase_identity_token();
    if ($token) {
        printf('<script>window.addEventListener("load",function(){var t=setInterval(function(){if(window.Agentbase){window.Agentbase.identify(%s);clearInterval(t);}},200);});</script>', wp_json_encode($token));
    }
});
