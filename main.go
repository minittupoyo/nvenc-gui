package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed all:frontend/dist
var assets embed.FS

func init() {
	application.RegisterEvent[bool]("running")
	application.RegisterEvent[[]string]("files-dropped")
	application.RegisterEvent[bool]("close-requested")
}

func main() {
	svc := NewApp()
	app := application.New(application.Options{
		Name:        "NVEnc GUI",
		Description: "NVEncC frontend",
		Services:    []application.Service{application.NewService(svc)},
		Assets:      application.AssetOptions{Handler: application.AssetFileServerFS(assets)},
	})

	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "NVEnc GUI",
		Width:            1180,
		Height:           760,
		MinWidth:         960,
		MinHeight:        620,
		BackgroundColour: application.NewRGB(255, 255, 255),
		URL:              "/",
		EnableFileDrop:   true,
	})

	win.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
		app.Event.Emit("files-dropped", e.Context().DroppedFiles())
	})
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if svc.IsRunning() {
			e.Cancel()
			app.Event.Emit("close-requested", true)
		}
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
