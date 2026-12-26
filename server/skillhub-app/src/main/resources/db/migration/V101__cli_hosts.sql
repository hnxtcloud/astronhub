INSERT INTO system_setting (setting_key, value_json)
VALUES ('cli.hosts', '{"content":"22.56.110.66 cloud.xt.com\n22.56.110.66 fe.xt.com\n22.56.110.66 xt.design\n22.56.110.66 xt.design.pro\n22.56.110.66 map.xt.com\n22.56.110.66 charts.xt.com\n22.56.110.66 wiki.xt.com\n22.56.110.66 mobile.xt.com\n22.56.110.82 chat.xt.com\n22.56.110.66 visual.xt.com\n22.56.110.61 npm.xt.com\n22.56.110.25 gitlab.xt.com\n22.56.110.66 auth.xt.com\n22.56.110.66 xthub.xt.com\n22.56.110.66 ai.xt.com\n"}')
ON CONFLICT (setting_key) DO NOTHING;
