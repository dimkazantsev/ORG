-- Disposable geography stand only. One closing marker per room and exact card.
CREATE TABLE IF NOT EXISTS qwiz_geo_stand.finish_gate(
 room bigint NOT NULL, card integer NOT NULL, advanced_us bigint,
 PRIMARY KEY(room,card)
);
