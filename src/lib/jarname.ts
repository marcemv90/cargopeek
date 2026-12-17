// What the name of a Java archive says about the library inside. A jar built by Gradle
// or Ant has no META-INF/maven descriptor, so nothing in the file gives its groupId,
// and OSV asks for `group:artifact`. The file name still carries the artifact and the
// version (`guava-31.1-jre.jar`), and for the libraries everyone uses the group is
// the same wherever they come from. That is a guess, and it is shown as one:
// `Pkg.inferred` is set, the group of a guess is looked up here when the layers are
// replayed (so improving the table needs no new index), and a name nobody knows stays
// a bare artifact id that is listed and never sent to OSV.
//
// Framework-free and with no imports at run time, so the layer worker, the tests and a
// plain `node` script share it.
import type { Pkg } from './packages';

// The platform a native library was built for ("netty-...-4.1.94.Final-linux-x86_64.jar"),
// and the classifiers of a build that bundles its own dependencies. They are not part of
// the version.
const PLATFORM = /-(?:linux|osx|macosx|windows|win32|win64|freebsd|solaris)(?:[-_][\w]+)*$/i;
const BUNDLE = /-(?:all|shaded|fat|uber|standalone|with-dependencies|jar-with-dependencies|classes|min|no_aop|nodeps?)$/i;
// Jars that hold the sources, the documentation or the tests of a library, never the
// library: they are not what runs.
const NOT_THE_LIBRARY = /-(?:sources?|javadoc|javadocs|tests?|test-sources|testsources)$/i;
const COORDINATE = /^[\w.+-]{1,200}$/;

// The artifact id and the version of "artifact-1.2.3[-classifier].jar", or null for a
// name that gives no version (`app.jar`, `rt.jar`) or is not the runtime library.
// The artifact is what comes before the first dash that a digit follows.
export function parseJarName(file: string): { artifact: string; version: string } | null {
  const base = file.slice(file.lastIndexOf('/') + 1);
  if (!/\.jar$/i.test(base)) return null;
  let rest = base.slice(0, -4);
  if (NOT_THE_LIBRARY.test(rest)) return null;
  rest = rest.replace(PLATFORM, '').replace(BUNDLE, '');
  const match = /^([^-].*?)-(\d.*)$/.exec(rest);
  if (!match) return null;
  const [, artifact, version] = match;
  if (!COORDINATE.test(artifact) || !COORDINATE.test(version)) return null;
  return { artifact, version };
}

// The library a jar without a descriptor is, as far as its name says: the artifact and
// the version, the group still unknown.
export function guessFromName(file: string): Pkg | null {
  const parsed = parseJarName(file);
  return parsed ? { kind: 'maven', name: parsed.artifact, version: parsed.version, inferred: 'file-name' } : null;
}

const major = (version: string): number => Number.parseInt(version, 10) || 0;

type Group = string | ((version: string) => string);

// Artifacts whose groupId is the same in every build anybody makes of them, by exact
// artifact id. Only coordinates that are certain are here: a wrong entry would tell
// someone their image has another library's advisories. Where the group moved between
// versions the entry says which one holds.
const BY_GROUP: Record<string, string> = {
  // Logging
  'org.apache.logging.log4j': 'log4j-api log4j-core log4j-slf4j-impl log4j-slf4j2-impl log4j-1.2-api log4j-jul log4j-web log4j-jcl log4j-to-slf4j log4j-layout-template-json log4j-iostreams log4j-jpl log4j-appserver log4j-taglib log4j-flume-ng log4j-nosql',
  'log4j': 'log4j',
  'ch.qos.logback': 'logback-classic logback-core logback-access',
  'ch.qos.reload4j': 'reload4j',
  'org.slf4j': 'slf4j-api slf4j-simple slf4j-nop slf4j-jdk14 slf4j-log4j12 slf4j-reload4j slf4j-jcl slf4j-ext slf4j-jdk-platform-logging jcl-over-slf4j jul-to-slf4j log4j-over-slf4j',
  'commons-logging': 'commons-logging',
  'org.jboss.logging': 'jboss-logging',
  'org.tinylog': 'tinylog-api tinylog-impl',
  // JSON, XML, YAML
  'com.fasterxml.jackson.core': 'jackson-core jackson-databind jackson-annotations',
  'com.fasterxml.jackson': 'jackson-bom',
  'org.codehaus.jackson': 'jackson-core-asl jackson-mapper-asl jackson-jaxrs jackson-xc',
  'com.google.code.gson': 'gson',
  'org.yaml': 'snakeyaml',
  'org.snakeyaml': 'snakeyaml-engine',
  'com.fasterxml.woodstox': 'woodstox-core',
  'org.codehaus.woodstox': 'stax2-api',
  'org.codehaus.jettison': 'jettison',
  'net.minidev': 'json-smart accessors-smart',
  'com.jayway.jsonpath': 'json-path',
  'com.alibaba': 'fastjson',
  'com.alibaba.fastjson2': 'fastjson2',
  'com.thoughtworks.xstream': 'xstream',
  'org.jsoup': 'jsoup',
  'org.jdom': 'jdom2',
  'xerces': 'xercesImpl',
  'xml-apis': 'xml-apis',
  'xalan': 'xalan',
  'jaxen': 'jaxen',
  'org.apache.xmlbeans': 'xmlbeans',
  // Apache Commons that kept the old group
  'commons-io': 'commons-io',
  'commons-codec': 'commons-codec',
  'commons-collections': 'commons-collections',
  'commons-beanutils': 'commons-beanutils commons-beanutils-core',
  'commons-fileupload': 'commons-fileupload',
  'commons-httpclient': 'commons-httpclient',
  'commons-digester': 'commons-digester',
  'commons-cli': 'commons-cli',
  'commons-lang': 'commons-lang',
  'commons-net': 'commons-net',
  'commons-pool': 'commons-pool',
  'commons-dbcp': 'commons-dbcp',
  'commons-validator': 'commons-validator',
  'commons-configuration': 'commons-configuration',
  'commons-jxpath': 'commons-jxpath',
  // Apache Commons that moved to org.apache.commons
  'org.apache.commons': 'commons-lang3 commons-text commons-compress commons-collections4 commons-math3 commons-pool2 commons-dbcp2 commons-configuration2 commons-csv commons-exec commons-jexl3 commons-vfs2 commons-imaging commons-crypto commons-email',
  // Google
  'com.google.guava': 'guava failureaccess listenablefuture',
  'com.google.protobuf': 'protobuf-java protobuf-java-util protobuf-javalite protobuf-kotlin protoc',
  'com.google.code.findbugs': 'jsr305',
  'com.google.errorprone': 'error_prone_annotations',
  'com.google.j2objc': 'j2objc-annotations',
  'org.checkerframework': 'checker-qual',
  'com.google.inject': 'guice',
  'com.google.inject.extensions': 'guice-assistedinject guice-multibindings guice-servlet guice-persist',
  'com.google.auto.value': 'auto-value auto-value-annotations',
  'com.google.auto.service': 'auto-service auto-service-annotations',
  'com.google.auto': 'auto-common',
  'com.google.http-client': 'google-http-client google-http-client-gson google-http-client-jackson2 google-http-client-apache-v2 google-http-client-appengine',
  'com.google.api-client': 'google-api-client',
  'com.google.oauth-client': 'google-oauth-client',
  'com.google.api': 'gax gax-grpc gax-httpjson api-common',
  'com.google.api.grpc': 'proto-google-common-protos',
  'io.grpc': 'grpc-api grpc-core grpc-context grpc-netty grpc-netty-shaded grpc-okhttp grpc-protobuf grpc-protobuf-lite grpc-stub grpc-auth grpc-alts grpc-grpclb grpc-services grpc-testing grpc-xds grpc-util grpc-census grpc-inprocess grpc-rls grpc-servlet grpc-binder',
  'io.perfmark': 'perfmark-api',
  'io.opencensus': 'opencensus-api opencensus-contrib-grpc-metrics opencensus-contrib-http-util',
  // Netty and servers
  'io.netty': 'netty-all netty-buffer netty-common',
  'org.apache.tomcat': 'tomcat-annotations-api tomcat-api tomcat-catalina tomcat-coyote tomcat-jasper tomcat-jasper-el tomcat-servlet-api tomcat-juli tomcat-util tomcat-util-scan tomcat-websocket tomcat-websocket-api tomcat-jdbc tomcat-dbcp tomcat-el-api tomcat-jsp-api tomcat-jni tomcat-tribes',
  'org.eclipse.jetty': 'jetty-server jetty-util jetty-http jetty-io jetty-servlet jetty-servlets jetty-security jetty-webapp jetty-xml jetty-client jetty-continuation jetty-jmx jetty-util-ajax jetty-proxy jetty-rewrite jetty-deploy jetty-annotations jetty-plus jetty-jndi',
  'io.undertow': 'undertow-core undertow-servlet undertow-websockets-jsr',
  'org.jboss.xnio': 'xnio-api xnio-nio',
  // HTTP clients
  'org.apache.httpcomponents': 'httpclient httpcore httpcore-nio httpasyncclient httpmime httpclient-cache fluent-hc',
  'org.apache.httpcomponents.client5': 'httpclient5',
  'org.apache.httpcomponents.core5': 'httpcore5 httpcore5-h2',
  'com.squareup.okhttp3': 'logging-interceptor okhttp-urlconnection okhttp-sse mockwebserver',
  'com.squareup.okio': 'okio okio-jvm',
  'com.squareup.retrofit2': 'retrofit converter-gson converter-jackson adapter-rxjava2',
  'com.squareup': 'javapoet',
  // Spring
  'org.springframework': 'spring-core spring-beans spring-context spring-context-support spring-aop spring-aspects spring-expression spring-web spring-webmvc spring-webflux spring-jdbc spring-jms spring-messaging spring-orm spring-oxm spring-r2dbc spring-test spring-tx spring-websocket spring-instrument spring-jcl',
  'org.springframework.boot': 'spring-boot spring-boot-autoconfigure spring-boot-actuator spring-boot-actuator-autoconfigure spring-boot-loader spring-boot-devtools spring-boot-configuration-processor spring-boot-test spring-boot-test-autoconfigure',
  'org.springframework.security': 'spring-security-core spring-security-web spring-security-config spring-security-crypto spring-security-ldap spring-security-acl spring-security-test spring-security-taglibs spring-security-messaging spring-security-rsocket spring-security-oauth2-client spring-security-oauth2-core spring-security-oauth2-jose spring-security-oauth2-resource-server spring-security-saml2-service-provider',
  'org.springframework.data': 'spring-data-commons spring-data-jpa spring-data-jdbc spring-data-relational spring-data-r2dbc spring-data-mongodb spring-data-redis spring-data-elasticsearch spring-data-cassandra spring-data-ldap spring-data-keyvalue spring-data-rest-core spring-data-rest-webmvc spring-data-neo4j spring-data-couchbase',
  'org.springframework.cloud': 'spring-cloud-commons spring-cloud-context spring-cloud-config-client spring-cloud-config-server',
  'org.springframework.retry': 'spring-retry',
  'org.springframework.kafka': 'spring-kafka',
  'org.springframework.amqp': 'spring-amqp spring-rabbit',
  'org.springframework.hateoas': 'spring-hateoas',
  'org.springframework.session': 'spring-session-core spring-session-data-redis spring-session-jdbc',
  'org.springframework.ldap': 'spring-ldap-core',
  'org.springframework.integration': 'spring-integration-core',
  'org.springframework.batch': 'spring-batch-core spring-batch-infrastructure',
  'org.springframework.ws': 'spring-ws-core',
  'io.springfox': 'springfox-core springfox-spi springfox-spring-web springfox-swagger2 springfox-swagger-ui springfox-oas springfox-schema springfox-bean-validators',
  'org.springdoc': 'springdoc-openapi-ui springdoc-openapi-common springdoc-openapi-webmvc-core springdoc-openapi-webflux-core springdoc-openapi-starter-webmvc-ui springdoc-openapi-starter-common',
  // Reactive
  'io.projectreactor': 'reactor-core reactor-test reactor-extra reactor-tools',
  'io.projectreactor.netty': 'reactor-netty reactor-netty-core reactor-netty-http',
  'org.reactivestreams': 'reactive-streams',
  // Languages
  'org.jetbrains.kotlin': 'kotlin-stdlib kotlin-stdlib-jdk8 kotlin-stdlib-jdk7 kotlin-stdlib-common kotlin-reflect kotlin-script-runtime kotlin-test kotlin-compiler-embeddable',
  'org.jetbrains.kotlinx': 'kotlinx-coroutines-core kotlinx-coroutines-core-jvm kotlinx-coroutines-jdk8 kotlinx-coroutines-reactor kotlinx-coroutines-android kotlinx-serialization-core kotlinx-serialization-core-jvm kotlinx-serialization-json kotlinx-serialization-json-jvm',
  'org.scala-lang': 'scala-library scala-reflect scala-compiler',
  'org.mozilla': 'rhino',
  'org.jruby': 'jruby-complete',
  'org.python': 'jython-standalone',
  'org.mvel': 'mvel2',
  'org.antlr': 'antlr4-runtime antlr-runtime antlr4 ST4',
  // Cryptography and tokens
  'com.nimbusds': 'nimbus-jose-jwt oauth2-oidc-sdk',
  'io.jsonwebtoken': 'jjwt jjwt-api jjwt-impl jjwt-jackson',
  'com.auth0': 'java-jwt',
  'org.bitbucket.b_c': 'jose4j',
  'com.microsoft.azure': 'msal4j',
  'org.apache.sshd': 'sshd-core sshd-common sshd-sftp',
  'org.apache.mina': 'mina-core',
  'org.apache.santuario': 'xmlsec',
  // Databases and drivers
  'org.postgresql': 'postgresql',
  'mysql': 'mysql-connector-java',
  'com.mysql': 'mysql-connector-j',
  'org.mariadb.jdbc': 'mariadb-java-client',
  'com.h2database': 'h2',
  'org.hsqldb': 'hsqldb',
  'org.apache.derby': 'derby derbyclient derbytools derbynet derbyshared',
  'org.xerial': 'sqlite-jdbc',
  'com.microsoft.sqlserver': 'mssql-jdbc',
  'com.oracle.database.jdbc': 'ojdbc8 ojdbc10 ojdbc11',
  'net.sourceforge.jtds': 'jtds',
  'org.mongodb': 'mongodb-driver-core mongodb-driver-sync mongodb-driver-reactivestreams mongo-java-driver bson',
  'redis.clients': 'jedis',
  'io.lettuce': 'lettuce-core',
  'org.redisson': 'redisson',
  'com.zaxxer': 'HikariCP HikariCP-java7',
  'com.mchange': 'c3p0 mchange-commons-java',
  'org.mybatis': 'mybatis mybatis-spring',
  'org.mybatis.spring.boot': 'mybatis-spring-boot-starter mybatis-spring-boot-autoconfigure',
  'org.liquibase': 'liquibase-core',
  'org.flywaydb': 'flyway-core',
  'org.quartz-scheduler': 'quartz',
  'org.hibernate': 'hibernate-entitymanager',
  'com.datastax.cassandra': 'cassandra-driver-core',
  'com.datastax.oss': 'java-driver-core',
  'com.github.ben-manes.caffeine': 'caffeine',
  // Big data and messaging
  'org.apache.kafka': 'kafka-clients kafka-streams kafka_2.12 kafka_2.13',
  'org.apache.zookeeper': 'zookeeper',
  'org.apache.curator': 'curator-framework curator-client curator-recipes',
  'org.apache.hadoop': 'hadoop-common hadoop-auth hadoop-hdfs hadoop-client hadoop-annotations hadoop-aws hadoop-yarn-api hadoop-yarn-common hadoop-yarn-client hadoop-mapreduce-client-core hadoop-mapreduce-client-common',
  'com.rabbitmq': 'amqp-client',
  'org.elasticsearch': 'elasticsearch elasticsearch-core elasticsearch-x-content',
  'org.elasticsearch.client': 'elasticsearch-rest-client elasticsearch-rest-high-level-client',
  'org.apache.solr': 'solr-core solr-solrj',
  'org.apache.camel': 'camel-core camel-spring camel-support camel-api camel-util camel-base camel-core-engine',
  // Web frameworks and templates
  'org.apache.struts': 'struts2-core struts-core',
  'org.apache.struts.xwork': 'xwork-core',
  'ognl': 'ognl',
  'org.freemarker': 'freemarker',
  'org.apache.velocity': 'velocity velocity-engine-core',
  'org.thymeleaf': 'thymeleaf thymeleaf-spring5 thymeleaf-spring6',
  'org.apache.cxf': 'cxf-core',
  'org.apache.wss4j': 'wss4j-ws-security-common wss4j-ws-security-dom wss4j-ws-security-policy-stax wss4j-ws-security-stax',
  'io.swagger.core.v3': 'swagger-jaxrs2 swagger-integration swagger-jaxrs2-servlet-initializer-v2',
  'io.swagger': 'swagger-jaxrs swagger-jersey2-jaxrs',
  'org.glassfish.jersey.core': 'jersey-client jersey-common jersey-server',
  'org.glassfish.jersey.inject': 'jersey-hk2',
  'org.glassfish.hk2': 'hk2-api hk2-locator hk2-utils',
  'jakarta.servlet': 'jakarta.servlet-api',
  'jakarta.annotation': 'jakarta.annotation-api',
  'jakarta.validation': 'jakarta.validation-api',
  'jakarta.persistence': 'jakarta.persistence-api',
  'jakarta.transaction': 'jakarta.transaction-api',
  'jakarta.inject': 'jakarta.inject-api',
  'jakarta.ws.rs': 'jakarta.ws.rs-api',
  'jakarta.xml.bind': 'jakarta.xml.bind-api',
  'jakarta.activation': 'jakarta.activation-api',
  'jakarta.mail': 'jakarta.mail-api',
  'javax.servlet': 'javax.servlet-api servlet-api',
  'javax.annotation': 'javax.annotation-api',
  'javax.inject': 'javax.inject',
  'javax.validation': 'validation-api',
  'javax.ws.rs': 'javax.ws.rs-api',
  'javax.xml.bind': 'jaxb-api',
  'com.sun.mail': 'javax.mail',
  // Testing and tools
  'junit': 'junit',
  'org.junit.jupiter': 'junit-jupiter junit-jupiter-api junit-jupiter-engine junit-jupiter-params',
  'org.junit.vintage': 'junit-vintage-engine',
  'org.hamcrest': 'hamcrest hamcrest-core hamcrest-library',
  'org.mockito': 'mockito-core mockito-inline mockito-junit-jupiter mockito-all',
  'org.assertj': 'assertj-core',
  'org.testng': 'testng',
  'net.bytebuddy': 'byte-buddy byte-buddy-agent',
  'org.objenesis': 'objenesis',
  'cglib': 'cglib cglib-nodep',
  'org.aspectj': 'aspectjweaver aspectjrt',
  'aopalliance': 'aopalliance',
  'org.projectlombok': 'lombok',
  'org.mapstruct': 'mapstruct mapstruct-processor',
  'joda-time': 'joda-time',
  'org.threeten': 'threetenbp',
  'net.java.dev.jna': 'jna jna-platform',
  'com.ibm.icu': 'icu4j',
  'com.beust': 'jcommander',
  'info.picocli': 'picocli',
  'args4j': 'args4j',
  'net.sf.jopt-simple': 'jopt-simple',
  'org.fusesource.jansi': 'jansi',
  'javax.cache': 'cache-api',
  'net.jcip': 'jcip-annotations',
  'org.testcontainers': 'testcontainers',
  'org.awaitility': 'awaitility',
  'io.rest-assured': 'rest-assured',
  'org.hdrhistogram': 'HdrHistogram',
  'org.latencyutils': 'LatencyUtils',
  // Documents and compression
  'org.apache.poi': 'poi poi-ooxml poi-scratchpad poi-ooxml-schemas poi-ooxml-lite',
  'org.apache.pdfbox': 'pdfbox fontbox xmpbox pdfbox-tools',
  'org.apache.tika': 'tika-core tika-parsers',
  'org.tukaani': 'xz',
  'org.xerial.snappy': 'snappy-java',
  'com.github.luben': 'zstd-jni',
  // Build tools
  'org.apache.ant': 'ant ant-launcher ant-junit',
  'org.apache.maven': 'maven-core maven-model maven-model-builder maven-artifact maven-settings maven-settings-builder maven-plugin-api maven-repository-metadata maven-builder-support maven-compat maven-embedder maven-resolver-provider maven-slf4j-provider',
  'org.codehaus.plexus': 'plexus-utils plexus-classworlds plexus-interpolation plexus-component-annotations',
  'org.apache.maven.shared': 'maven-shared-utils',
  'org.eclipse.sisu': 'org.eclipse.sisu.plexus org.eclipse.sisu.inject',
  'com.github.javaparser': 'javaparser-core',
  // Observability
  'io.micrometer': 'micrometer-core micrometer-commons micrometer-observation micrometer-jakarta9 micrometer-registry-prometheus',
  'io.opentelemetry': 'opentelemetry-api opentelemetry-sdk opentelemetry-context opentelemetry-sdk-common opentelemetry-sdk-trace opentelemetry-sdk-metrics opentelemetry-sdk-logs opentelemetry-exporter-otlp',
  'com.amazonaws': 'aws-java-sdk jmespath-java',
  'software.amazon.awssdk': 'sdk-core aws-core apache-client netty-nio-client url-connection-client http-client-spi aws-json-protocol aws-query-protocol aws-xml-protocol protocol-core',
  'com.azure': 'azure-core azure-core-http-netty azure-identity azure-storage-blob azure-storage-common azure-json azure-xml azure-security-keyvault-secrets',
};

// The same, for the artifacts whose group depends on the version.
const BY_VERSION: Record<string, Group> = {
  'hibernate-core': (v) => (major(v) >= 6 ? 'org.hibernate.orm' : 'org.hibernate'),
  'hibernate-validator': (v) => (major(v) >= 6 ? 'org.hibernate.validator' : 'org.hibernate'),
  okhttp: (v) => (major(v) >= 3 ? 'com.squareup.okhttp3' : 'com.squareup.okhttp'),
  rxjava: (v) => (major(v) >= 3 ? 'io.reactivex.rxjava3' : major(v) === 2 ? 'io.reactivex.rxjava2' : 'io.reactivex'),
  asm: (v) => (major(v) >= 4 ? 'org.ow2.asm' : 'asm'),
  'asm-commons': (v) => (major(v) >= 4 ? 'org.ow2.asm' : 'asm'),
  'asm-tree': (v) => (major(v) >= 4 ? 'org.ow2.asm' : 'asm'),
  'asm-util': (v) => (major(v) >= 4 ? 'org.ow2.asm' : 'asm'),
  'asm-analysis': (v) => (major(v) >= 4 ? 'org.ow2.asm' : 'asm'),
  // jsch 0.1 is com.jcraft's; the fork that went on from 0.2 is com.github.mwiede's.
  jsch: (v) => (/^0\.[2-9]/.test(v) ? 'com.github.mwiede' : 'com.jcraft'),
  'plexus-cipher': (v) => (major(v) >= 2 ? 'org.codehaus.plexus' : 'org.sonatype.plexus'),
  'plexus-sec-dispatcher': (v) => (major(v) >= 2 ? 'org.codehaus.plexus' : 'org.sonatype.plexus'),
  'hibernate-envers': (v) => (major(v) >= 6 ? 'org.hibernate.orm' : 'org.hibernate'),
  dom4j: (v) => (major(v) >= 2 ? 'org.dom4j' : 'dom4j'),
  ehcache: (v) => (major(v) >= 3 ? 'org.ehcache' : 'net.sf.ehcache'),
  jline: (v) => (major(v) >= 3 ? 'org.jline' : 'jline'),
  groovy: (v) => (major(v) >= 4 ? 'org.apache.groovy' : 'org.codehaus.groovy'),
  'groovy-all': (v) => (major(v) >= 4 ? 'org.apache.groovy' : 'org.codehaus.groovy'),
  'groovy-json': (v) => (major(v) >= 4 ? 'org.apache.groovy' : 'org.codehaus.groovy'),
  'groovy-xml': (v) => (major(v) >= 4 ? 'org.apache.groovy' : 'org.codehaus.groovy'),
  'groovy-sql': (v) => (major(v) >= 4 ? 'org.apache.groovy' : 'org.codehaus.groovy'),
  'groovy-templates': (v) => (major(v) >= 4 ? 'org.apache.groovy' : 'org.codehaus.groovy'),
  'swagger-annotations': (v) => (major(v) >= 2 ? 'io.swagger.core.v3' : 'io.swagger'),
  'swagger-models': (v) => (major(v) >= 2 ? 'io.swagger.core.v3' : 'io.swagger'),
  'swagger-core': (v) => (major(v) >= 2 ? 'io.swagger.core.v3' : 'io.swagger'),
};

// Families of artifacts that share a name prefix and a group. Only prefixes no other
// project uses.
const BY_PREFIX: readonly (readonly [prefix: string, group: string])[] = [
  ['jackson-dataformat-', 'com.fasterxml.jackson.dataformat'],
  ['jackson-datatype-', 'com.fasterxml.jackson.datatype'],
  ['jackson-module-', 'com.fasterxml.jackson.module'],
  ['jackson-jaxrs-', 'com.fasterxml.jackson.jaxrs'],
  ['netty-codec', 'io.netty'],
  ['netty-handler', 'io.netty'],
  ['netty-transport', 'io.netty'],
  ['netty-resolver', 'io.netty'],
  ['netty-tcnative', 'io.netty'],
  ['tomcat-embed-', 'org.apache.tomcat.embed'],
  ['spring-boot-starter', 'org.springframework.boot'],
  ['spring-cloud-starter', 'org.springframework.cloud'],
  ['bcprov-', 'org.bouncycastle'],
  ['bcpkix-', 'org.bouncycastle'],
  ['bcutil-', 'org.bouncycastle'],
  ['bctls-', 'org.bouncycastle'],
  ['bcpg-', 'org.bouncycastle'],
  ['bcmail-', 'org.bouncycastle'],
  ['aws-java-sdk-', 'com.amazonaws'],
  ['jersey-container-', 'org.glassfish.jersey.containers'],
  ['jersey-media-', 'org.glassfish.jersey.media'],
  ['resteasy-', 'org.jboss.resteasy'],
  ['junit-platform-', 'org.junit.platform'],
  ['activemq-', 'org.apache.activemq'],
  ['lucene-', 'org.apache.lucene'],
  ['selenium-', 'org.seleniumhq.selenium'],
  ['cxf-rt-', 'org.apache.cxf'],
  ['maven-resolver-', 'org.apache.maven.resolver'],
  ['wagon-', 'org.apache.maven.wagon'],
  ['org.eclipse.jgit', 'org.eclipse.jgit'],
  ['shiro-', 'org.apache.shiro'],
  ['google-cloud-', 'com.google.cloud'],
  ['google-auth-library-', 'com.google.auth'],
];

const KNOWN = new Map<string, string>();
for (const [group, artifacts] of Object.entries(BY_GROUP)) {
  for (const artifact of artifacts.split(' ')) {
    // An artifact in two groups is a mistake in the table, and it must not pick one by
    // order: it is left out until somebody decides.
    KNOWN.set(artifact, KNOWN.has(artifact) ? '' : group);
  }
}
const VERSIONED = new Map(Object.entries(BY_VERSION));

// The group a library of this name is published under, or null when nobody can say.
export function knownGroup(artifact: string, version: string): string | null {
  const byVersion = VERSIONED.get(artifact);
  if (byVersion) return typeof byVersion === 'function' ? byVersion(version) : byVersion;
  const exact = KNOWN.get(artifact);
  if (exact) return exact;
  if (exact === '') return null;
  for (const [prefix, group] of BY_PREFIX) if (artifact.startsWith(prefix)) return group;
  return null;
}

// What the replay does to a package found by its file name: with a known group it
// becomes `group:artifact`, which is what OSV is asked for. Without one it stays the
// bare artifact id. Both keep `inferred`, so every screen can say so.
export function resolveGuess(pkg: Pkg): Pkg {
  if (pkg.inferred !== 'file-name' || pkg.name.includes(':')) return pkg;
  const group = knownGroup(pkg.name, pkg.version);
  return group ? { ...pkg, name: `${group}:${pkg.name}` } : pkg;
}

// A Java library the file name identified, the group unknown: it can be listed and not
// looked up, because OSV needs the group.
export const hasNoGroup = (pkg: Pick<Pkg, 'kind' | 'name' | 'inferred'>): boolean =>
  pkg.kind === 'maven' && pkg.inferred === 'file-name' && !pkg.name.includes(':');

// For tests and the table check: every artifact the table names.
export const knownArtifacts = (): string[] => [...KNOWN.keys(), ...VERSIONED.keys()];
export const knownTable = (): Record<string, string> => ({ ...BY_GROUP });
