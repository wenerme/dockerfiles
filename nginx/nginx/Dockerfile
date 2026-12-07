ARG ALPINE_RELEASE=3.24.1
FROM wener/base:${ALPINE_RELEASE}

ARG VERSION=1.30.4-r1

RUN apk --no-cache add \
        nginx=${VERSION} \
        nginx-mod-stream nginx-mod-stream-js \
        nginx-mod-devel-kit \
        nginx-mod-http-{acme,brotli,cache-purge,dav-ext,echo,fancyindex,headers-more,js,lua,lua-upstream,set-misc,vts,zstd} \
    && chown -R nginx:www-data /var/lib/nginx \
    && mkdir -p /run/nginx/ \
    && mv /etc/nginx/modules/20_http_lua_upstream.conf /etc/nginx/modules/40_http_lua_upstream.conf
COPY root /
# PHP starts nginx by name, so use the same startup checks in both images.
COPY --chmod=0755 nginx-entrypoint.sh /usr/local/sbin/nginx

EXPOSE 80 443
STOPSIGNAL SIGQUIT
ENTRYPOINT ["/usr/local/sbin/nginx"]
CMD ["-g", "daemon off;"]
