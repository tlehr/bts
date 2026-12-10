FROM node:20-bookworm-slim

RUN apt-get update -qq && \
	apt-get install -qy make git && \
	rm -rf /var/lib/apt/lists/*

WORKDIR /bts
ADD package.json package-lock.json ./
RUN npm ci --only=prod

ADD . .

EXPOSE 4000 4001
CMD make run
