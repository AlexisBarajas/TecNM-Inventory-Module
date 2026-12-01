FROM postgres:17-alpine
COPY docker-entrypoint-with-tablespace.sh /usr/local/bin/docker-entrypoint-with-tablespace.sh
RUN chmod +x /usr/local/bin/docker-entrypoint-with-tablespace.sh
ENTRYPOINT ["docker-entrypoint-with-tablespace.sh"]
CMD ["postgres", "-c", "hba_file=/etc/postgresql/inventario.conf", "-c", "password_encryption=scram-sha-256"]
