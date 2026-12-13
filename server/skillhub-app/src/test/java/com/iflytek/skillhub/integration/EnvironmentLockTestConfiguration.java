package com.iflytek.skillhub.integration;

import java.sql.SQLException;
import javax.sql.DataSource;
import org.hibernate.resource.jdbc.spi.StatementInspector;
import org.springframework.boot.autoconfigure.orm.jpa.HibernatePropertiesCustomizer;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;

/** Keep PostgreSQL timestamp semantics while adapting row locks and JSON binding to H2. */
@TestConfiguration(proxyBeanMethods = false)
class EnvironmentLockTestConfiguration {

    @Bean
    HibernatePropertiesCustomizer environmentTestLocks(DataSource dataSource) throws SQLException {
        try (var connection = dataSource.getConnection()) {
            if (!"H2".equals(connection.getMetaData().getDatabaseProductName())) {
                return properties -> {};
            }
        }
        StatementInspector h2Sql = sql -> sql.replace(" for no key update", " for update")
                .replace("cast(? as jsonb)", "? format json");
        return properties -> properties.put("hibernate.session_factory.statement_inspector", h2Sql);
    }
}
