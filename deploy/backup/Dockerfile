# Yedek servisi: pg_dump/pg_restore (PostgreSQL 16, veritabanıyla aynı sürüm),
# günlük zamanlayıcı, isteğe bağlı GPG şifreleme ve rsync ile sunucu dışı kopya.
# Bağlam deponun kökü: docker build -f deploy/backup/Dockerfile .
FROM postgres:16-alpine
RUN apk add --no-cache bash coreutils findutils gnupg rsync openssh-client tzdata
COPY scripts/backup.sh scripts/restore-test.sh /usr/local/bin/
COPY deploy/backup/yedek.sh /usr/local/bin/yedek
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore-test.sh /usr/local/bin/yedek
ENV BACKUP_DIR=/backups
VOLUME /backups
HEALTHCHECK --interval=10m --timeout=10s --start-period=10m --retries=1 CMD ["yedek", "saglik"]
ENTRYPOINT ["yedek"]
CMD ["zamanla"]
