package com.laforgeos.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;

/**
 * Android's own "Save as". A web view has no downloads, so the page hands the
 * file over (NativeApp.save), the person picks where it goes, and it is written
 * there. It needs no permission: the app is given that one place to write.
 *
 * From the page: Capacitor.nativePromise('SaveFile', 'save', { name, type, data })
 * with the file in base64. It resolves once written, or rejects with code
 * "CANCELED" when the person goes back without choosing a place.
 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String name = call.getString("name");
        if (name == null || name.isEmpty() || call.getString("data") == null) {
            call.reject("There is no file to save.", "INVALID");
            return;
        }
        Intent saveAs = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(call, saveAs, "placed");
        } catch (ActivityNotFoundException none) {
            call.reject("There's nowhere on this device to save a file.", "FAILED");
        }
    }

    /**
     * What Android keeps of the call while the person picks a place. Not the
     * file: Android takes about a megabyte there and ends an app that hands it
     * more, so a picture closed the app when it was about to be saved.
     */
    @Override
    protected Bundle saveInstanceState() {
        return null;
    }

    @ActivityCallback
    private void placed(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent back = result.getData();
        Uri place = result.getResultCode() == Activity.RESULT_OK && back != null ? back.getData() : null;
        if (place == null) {
            call.reject("The file was not saved.", "CANCELED");
            return;
        }
        byte[] file = Base64.decode(call.getString("data"), Base64.DEFAULT);
        try (OutputStream out = getContext().getContentResolver().openOutputStream(place)) {
            if (out == null) throw new IOException("no stream");
            out.write(file);
            call.resolve();
        } catch (IOException | SecurityException failed) {
            call.reject("The file couldn't be saved.", "FAILED");
        }
    }
}
