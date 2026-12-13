package main

import (
	"database/sql"
	"path/filepath"
	"slices"
	"testing"
)

func TestTreeRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tree.sqlite")
	open := func() (*app, *sql.DB) {
		db, err := sql.Open("sqlite", path)
		if err != nil {
			t.Fatal(err)
		}
		a, err := setup(db, randomID())
		if err != nil {
			t.Fatal(err)
		}
		return a, db
	}
	a, db := open()
	for _, id := range []int{1, 2} {
		if a.editChannel("delete", id, "") == nil {
			t.Fatal("protected channel")
		}
	}
	child := a.nextID
	if err := a.editChannel("create", 2, "Extra"); err != nil {
		t.Fatal(err)
	}
	if a.editChannel("create", 2, " extra ") == nil {
		t.Fatal("duplicate")
	}
	if err := a.editChannel("up", child, ""); err != nil {
		t.Fatal(err)
	}
	if err := a.editChannel("rename", child, "Changed"); err != nil {
		t.Fatal(err)
	}
	if err := a.editChannel("delete", 3, ""); err != nil {
		t.Fatal(err)
	}
	if err := a.placeChannel("inside", 2, "", 5); err != nil {
		t.Fatal(err)
	}
	if a.placeChannel("inside", 5, "", child) == nil {
		t.Fatal("cycle allowed")
	}
	if err := a.placeChannel("before", child, "", 2); err != nil {
		t.Fatal(err)
	}
	if err := a.placeChannel("after", child, "", 2); err != nil {
		t.Fatal(err)
	}
	db.Close()
	b, db := open()
	defer db.Close()
	if !slices.Equal(a.channels, b.channels) || a.nextID != b.nextID {
		t.Fatalf("restart: %v != %v", a.channels, b.channels)
	}
}
